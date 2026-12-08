#!/usr/bin/env node
// cherry-runtime.mjs — container runtime facade used by server.mjs (PTY bridge)
// and agent/cherry-agent.mjs (provisioning + metrics + registration).
// Real containers = user-namespace (unshare) + chroot into a hardlink-cloned
// Ubuntu 24.04 rootfs, supervised by keeper.sh under fleet-holder.mjs.
import { spawn, execSync } from "node:child_process";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const HERE = path.dirname(new URL(import.meta.url).pathname);
export const BASE = process.env.CHERRY_BASE ?? "/home/z/my-project/cherry-infra";
const INSTANCES = `${BASE}/instances`;
const SOCK = "/tmp/cherrycloud-holder.sock";
const LOG = "/tmp/cherrycloud-runtime.log";

function log(...a) { try { fs.appendFileSync(LOG, `[${new Date().toISOString()}] ${a.join(" ")}\n`); } catch {} }
export function sshPortFor(id) {
  let h = 5381;
  for (let i = 0; i < id.length; i++) h = (Math.imul(h, 33) + id.charCodeAt(i)) | 0;
  return 21000 + Math.abs(h) % 9000;
}
export function genPassword() {
  const A = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const pick = () => A[Math.floor(Math.random() * A.length)];
  return `${pick()}${pick()}${pick()}${pick()}-${pick()}${pick()}${pick()}${pick()}-${pick()}${pick()}${pick()}${pick()}`;
}
function sh(cmd, timeoutMs = 120000) {
  return new Promise((resolve) => {
    let out = "";
    try {
      out = execSync(cmd, { timeout: timeoutMs, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      resolve({ out, rc: 0 });
    } catch (e) {
      resolve({ out: (e.stdout ?? "") + (e.stderr ?? ""), rc: e.status ?? 1 });
    }
  });
}

// ---------------- infra ----------------
let bootPromise = null;
async function ensureInfra() {
  if (bootPromise) return bootPromise;
  bootPromise = (async () => {
    fs.mkdirSync(`${BASE}/instances`, { recursive: true });
    for (const f of ["keeper.sh", "build-instance.sh", "bootstrap.sh"]) {
      const src = path.join(HERE, f);
      const dst = path.join(BASE, f);
      try { fs.copyFileSync(src, dst); fs.chmodSync(dst, 0o755); } catch (e) { log("infra copy failed", f, String(e)); }
    }
    // template build runs in the background (downloads ubuntu-base + apt installs)
    sh(`bash ${BASE}/bootstrap.sh >> /tmp/cherrycloud-bootstrap.log 2>&1`, 60 * 60 * 1000).then((r) => {
      log("bootstrap finished rc=" + r.rc);
    });
    return { ok: true };
  })();
  return bootPromise;
}

export function templateReady() {
  try { return fs.existsSync(`${BASE}/template/root/bin/bash`) && fs.existsSync(`${BASE}/template/root/.cherry-provisioned`); }
  catch { return false; }
}
export function templateBashOnly() {
  try { return fs.existsSync(`${BASE}/template/root/bin/bash`); }
  catch { return false; }
}

// ---------------- holder ----------------
async function holderAlive() {
  try { fs.statSync(SOCK); } catch { return false; }
  const r = await holderCall({ op: "ping" }, 4000).catch(() => null);
  return Boolean(r?.ok);
}
export async function ensureHolder() {
  await ensureInfra();
  if (await holderAlive()) return { ok: true };
  log("spawning fleet-holder (userns)");
  const child = spawn("unshare", ["--user", "--map-root-user", "--fork", "node", path.join(HERE, "fleet-holder.mjs")], {
    detached: true,
    stdio: "ignore",
    env: { ...process.env, CHERRY_BASE: BASE, CHERRY_RUNTIME_DIR: HERE },
  });
  child.unref();
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250));
    try { fs.statSync(SOCK); } catch { continue; }
    const r = await holderCall({ op: "ping" }, 3000).catch(() => null);
    if (r?.ok) return { ok: true };
  }
  return { ok: false, error: "holder did not answer within 10s" };
}

export function holderCall(req, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(SOCK);
    let buf = "";
    const t = setTimeout(() => { sock.destroy(); reject(new Error("holder timeout")); }, timeoutMs);
    sock.on("connect", () => sock.write(JSON.stringify(req) + "\n"));
    sock.on("data", (d) => {
      buf += d.toString("utf8");
      const idx = buf.indexOf("\n");
      if (idx >= 0) {
        clearTimeout(t);
        sock.end();
        try { resolve(JSON.parse(buf.slice(0, idx))); } catch (e) { reject(e); }
      }
    });
    sock.on("error", (e) => { clearTimeout(t); reject(e); });
  });
}

// ---------------- container lifecycle ----------------
export function metaPath(id) { return `${INSTANCES}/${id}/meta.json`; }
export function readMeta(id) {
  try { return JSON.parse(fs.readFileSync(metaPath(id), "utf8")); } catch { return null; }
}
export function writeMeta(id, meta) {
  fs.mkdirSync(`${INSTANCES}/${id}`, { recursive: true });
  fs.writeFileSync(metaPath(id), JSON.stringify(meta, null, 2));
}
export function containerRoot(id) { return `${INSTANCES}/${id}/root`; }

export async function materialize(id) {
  await ensureInfra();
  const r = await sh(`bash ${BASE}/build-instance.sh ${id}`, 300000);
  return r.rc === 0;
}

export async function startContainer({ id, ipv4 = "10.77.0.2", ipv6 = "fd5c:71a3::2", ramMb = 1024, cpu = 1, hostname = id, sshPassword }) {
  const holder = await ensureHolder();
  if (!holder.ok) return holder;
  if (!templateBashOnly()) return { ok: false, error: "template not built yet (first boot downloads ubuntu-base + apt installs — check /tmp/cherrycloud-bootstrap.log)" };
  const built = await materialize(id);
  if (!built) return { ok: false, error: "build-instance.sh failed" };
  const meta = { id, hostname, ipv4, ipv6, ramMb, cpu, sshPort: sshPortFor(id), createdAt: new Date().toISOString(), state: "running" };
  writeMeta(id, meta);
  const r = await holderCall({ op: "startVps", id, root: containerRoot(id), ipv4, ipv6, ramMb, cpu, hostname, sshPassword, sshPort: sshPortFor(id) }, 40000);
  log("startContainer", id, JSON.stringify(r).slice(0, 300));
  return r;
}

export async function stopContainer(id) {
  const r = await holderCall({ op: "stopVps", id }, 20000);
  const meta = readMeta(id);
  if (meta) { meta.state = "stopped"; writeMeta(id, meta); }
  return r;
}

export async function execInContainer(id, cmd, timeoutMs = 120000, opts = {}) {
  const meta = readMeta(id);
  if (!meta) return { ok: false, error: `unknown container ${id}` };
  if (meta.state === "stopped") return { ok: false, error: `container ${id} is stopped` };
  return holderCall({
    op: "exec", id, root: containerRoot(id), ipv4: meta.ipv4, ipv6: meta.ipv6,
    ramMb: meta.ramMb, cpu: meta.cpu, hostname: meta.hostname, cmd, timeoutMs,
    net: opts.net !== false,
  }, timeoutMs + 15000);
}

// PTY session: holder flips the control socket into a raw bridge. server.mjs pumps WS <-> this socket.
export function openSession(id) {
  const meta = readMeta(id);
  if (!meta) return Promise.reject(new Error(`unknown container ${id}`));
  if (meta.state === "stopped") return Promise.reject(new Error(`container ${id} is stopped`));
  return new Promise((resolve, reject) => {
    const sock = net.connect(SOCK);
    let buf = "";
    const fail = (e) => { try { sock.destroy(); } catch {} reject(e); };
    sock.on("error", fail);
    sock.on("connect", () => {
      sock.write(JSON.stringify({
        op: "session", id, root: containerRoot(id), ipv4: meta.ipv4, ipv6: meta.ipv6,
        ramMb: meta.ramMb, cpu: meta.cpu, hostname: meta.hostname,
      }) + "\n");
    });
    sock.on("data", (d) => {
      buf += d.toString("utf8");
      const idx = buf.indexOf("\n");
      if (idx >= 0) {
        try {
          const resp = JSON.parse(buf.slice(0, idx));
          if (resp.ok) resolve({ sock, rest: Buffer.from(buf.slice(idx + 1)) });
          else fail(new Error(resp.error ?? "session refused"));
        } catch (e) { fail(e); }
      }
    });
  });
}

export async function listKeepers() {
  try {
    const r = await holderCall({ op: "listKeepers" }, 6000);
    return r?.keepers ?? [];
  } catch { return []; }
}

export async function status() {
  const metaIds = fs.existsSync(INSTANCES) ? fs.readdirSync(INSTANCES).filter((d) => fs.existsSync(`${INSTANCES}/${d}/meta.json`)) : [];
  return {
    running: true,
    base: BASE,
    templateReady: templateReady(),
    containers: metaIds.map((id) => {
      const m = readMeta(id);
      return { id, label: m?.hostname ?? id, kind: id.startsWith("demo") ? "demo (panel host)" : "fleet container", state: m?.state ?? "?" };
    }),
  };
}

export function hasLocalContainer(id) {
  const m = readMeta(id);
  return Boolean(m);
}

// host facts for the agent — REAL measured values only
export async function hostFacts() {
  const out = { hostname: os.hostname(), platform: os.platform(), arch: os.arch(), cores: os.cpus().length, cpuModel: os.cpus()[0]?.model ?? "unknown", totalMemMb: Math.round(os.totalmem() / 1024 / 1024) };
  return out;
}
