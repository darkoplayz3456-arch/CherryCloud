#!/usr/bin/env node
// server.mjs — CherryCloud single-port server:
//   * Next.js handles all HTTP (pages + API routes)
//   * WebSocket upgrades on /api/terminal are handled HERE and bridged to real PTYs:
//       - fleet container on this host  -> holder session (unshare + chroot + script PTY)
//       - demo-0                        -> real container if built, else honest host-shell PTY
//   * Auth: admin session cookie (HMAC, same secret as the panel) or portal token.
import { createServer } from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import next from "next";
import { WebSocketServer } from "ws";
import { spawn } from "node:child_process";
import * as RT from "./runtime/cherry-runtime.mjs";

const PORT = Number(process.env.PORT ?? 3000);
const dev = process.env.NODE_ENV !== "production";
const FLEET_FILE = process.env.CHERRY_FLEET_FILE ?? new URL("./data/fleet.json", import.meta.url).pathname;

function log(...a) { console.log(`[${new Date().toISOString()}]`, ...a); }

const app = next({ dev });
const handle = app.getRequestHandler();
await app.prepare();

// expose runtime to Next API routes (same process)
globalThis.__CHERRY_RUNTIME = RT;
RT.ensureHolder().then((r) => log("holder:", r.ok ? "ready" : r.error)).catch((e) => log("holder error:", String(e)));

// background: build the demo container once the template is provisioned
let demoState = "waiting-template";
(async () => {
  for (let i = 0; i < 720; i++) { // up to 2h
    await new Promise((r) => setTimeout(r, 10000));
    if (RT.templateReady() && !RT.readMeta("demo-0")) {
      demoState = "building";
      log("building demo-0 container...");
      const pw = RT.genPassword();
      const r = await RT.startContainer({ id: "demo-0", ipv4: "10.77.0.9", ipv6: "fd5c:71a3::9", ramMb: 1024, cpu: 1, hostname: "demo-0", sshPassword: pw });
      fs.writeFileSync("/tmp/cherry-demo-0.json", JSON.stringify({ ...r, rootPassword: pw }, null, 2));
      demoState = r.ok ? "ready" : `failed: ${r.error ?? "?"}`;
      log("demo-0:", demoState);
      return;
    }
  }
})();

// ---- session verification (mirrors src/lib/auth.ts) ----
function verifySessionToken(token) {
  const secret = process.env.SESSION_SECRET;
  if (!secret || !token) return null;
  const dot = token.lastIndexOf(".");
  if (dot < 0) return null;
  const body = token.slice(0, dot), sig = token.slice(dot + 1);
  const expect = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (p.exp < Date.now() || p.role !== "admin") return null;
    return p;
  } catch { return null; }
}
function sessionFromCookieHeader(header) {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === "cc_session") return verifySessionToken(decodeURIComponent(v.join("=")));
  }
  return null;
}
function fleetLookupToken(token) {
  try {
    const fleet = JSON.parse(fs.readFileSync(FLEET_FILE, "utf8"));
    const s = fleet.servers.find((x) => x.accessToken === token);
    return s ?? null;
  } catch { return null; }
}

// ---- PTY wiring ----
function pump(ws, proc, kind) {
  let open = true;
  proc.stdout?.on("data", (d) => { if (open) { try { ws.send(d); } catch {} } });
  proc.stderr?.on("data", (d) => { if (open) { try { ws.send(d); } catch {} } });
  proc.on("exit", () => { open = false; try { ws.close(); } catch {} });
  ws.on("message", (data, isBinary) => {
    if (!open) return;
    // keepalive "\x00" — never typed into the shell
    if (!isBinary && data.length === 1 && data[0] === 0) return;
    if (!isBinary) {
      const s = data.toString("utf8");
      if (s.startsWith("{") && s.includes('"type":"resize"')) {
        try {
          const { rows, cols } = JSON.parse(s);
          proc.stdin?.write(`stty rows ${rows} cols ${cols}\n`);
          return;
        } catch {}
      }
    }
    try { proc.stdin?.write(data); } catch {}
  });
  ws.on("close", () => { open = false; try { proc.kill("SIGKILL"); } catch {} });
}

function pumpSocket(ws, sock, rest) {
  if (rest && rest.length) { try { ws.send(rest); } catch {} }
  sock.on("data", (d) => { try { ws.send(d); } catch {} });
  sock.on("close", () => { try { ws.close(); } catch {} });
  sock.on("error", () => { try { ws.close(); } catch {} });
  ws.on("message", (data, isBinary) => {
    if (!isBinary && data.length === 1 && data[0] === 0) return; // keepalive
    if (!isBinary) {
      const s = data.toString("utf8");
      if (s.startsWith("{") && s.includes('"type":"resize"')) {
        try {
          const { rows, cols } = JSON.parse(s);
          sock.write(`stty rows ${rows} cols ${cols}\n`);
          return;
        } catch {}
      }
    }
    try { sock.write(data); } catch {}
  });
  ws.on("close", () => { try { sock.destroy(); } catch {} });
}

function sendErr(ws, msg) {
  try { ws.send(JSON.stringify({ error: msg })); } catch {}
  setTimeout(() => { try { ws.close(); } catch {} }, 300);
}

const wss = new WebSocketServer({ noServer: true });
wss.on("connection", async (ws, req) => {
  const url = new URL(req.url ?? "/", "http://x");
  const serverId = url.searchParams.get("server");
  const portalToken = url.searchParams.get("portal");

  let targetId = null;
  if (portalToken) {
    const srv = fleetLookupToken(portalToken);
    if (!srv) return sendErr(ws, "invalid portal token");
    if (srv.status === "SUSPENDED") return sendErr(ws, "server suspended");
    targetId = srv.id;
  } else if (serverId) {
    const session = sessionFromCookieHeader(req.headers.cookie);
    if (!session) return sendErr(ws, "admin session required for server terminals");
    targetId = serverId;
  } else {
    return sendErr(ws, "missing server/portal parameter");
  }

  // demo-0: real container when built, honest host-shell PTY before that
  if (targetId === "demo-0") {
    const meta = RT.readMeta("demo-0");
    if (meta && meta.state === "running") {
      log("terminal: demo-0 -> holder session (real container)");
      const s = await RT.openSession("demo-0").catch((e) => null);
      if (s) return pumpSocket(ws, s.sock, s.rest);
      return sendErr(ws, `container session failed: is keeper alive? (${demoState})`);
    }
    log("terminal: demo-0 -> host-shell PTY (container not built yet)");
    const proc = spawn("setsid", ["script", "-qfc", "bash", "/dev/null"], {
      env: { ...process.env, TERM: "xterm-256color", PS1: "\\[\\e[1;35m\\]cherry-demo\\[\\e[0m\\]:\\w\\$ " },
      stdio: ["pipe", "pipe", "pipe"],
      detached: true,
    });
    ws.send(JSON.stringify({ error: null, note: "HOST-SHELL PTY (demo container still building — this is the panel host shell, not a container)" }));
    return pump(ws, proc, "host-shell");
  }

  // fleet container: must exist locally (provisioned by the agent on this host)
  const meta = RT.readMeta(targetId);
  if (!meta) {
    return sendErr(ws, `no local container for ${targetId} on this host (status: not provisioned here). Real containers appear after the host agent provisions them.`);
  }
  if (meta.state === "stopped") return sendErr(ws, `container ${targetId} is stopped`);
  const s = await RT.openSession(targetId).catch((e) => null);
  if (!s) return sendErr(ws, `container session failed for ${targetId}`);
  log("terminal: container session", targetId);
  pumpSocket(ws, s.sock, s.rest);
});

const server = createServer((req, res) => handle(req, res));
server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url ?? "/", "http://x");
  if (url.pathname !== "/api/terminal") { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
});
server.listen(PORT, "0.0.0.0", () => log(`CherryCloud server on :${PORT} (${dev ? "dev" : "production"})`));
