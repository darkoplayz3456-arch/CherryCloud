#!/usr/bin/env node
// cherry-agent.mjs — run this ON YOUR REAL HOST (the machine that owns the hardware).
//
//   export PANEL_URL=https://your-panel.vercel.app
//   export AGENT_TOKEN=<same token as the panel env>
//   node agent/cherry-agent.mjs            # provision all 100 + register + heartbeat
//   node agent/cherry-agent.mjs --limit 5  # provision only first 5 (test run)
//   node agent/cherry-agent.mjs --no-provision   # just heartbeat + execute queued commands
//
// What it does (all real):
//   1. Geolocates THE HOST ITSELF from its public IP via ipinfo.io (real DC location).
//   2. Measures the host's public IPv4 (curl -4 ifconfig.me) + IPv6 (curl -6 ifconfig.me).
//      Labels the IP honestly: dedicated if it's bound to a local interface, else shared-nat.
//   3. Builds the Ubuntu 24.04 template once (runtime/bootstrap.sh).
//   4. Creates + starts LXCs via the runtime (userns + chroot + keeper + real sshd).
//      Each gets a generated root password and a unique sshd port relayed on the host.
//   5. Registers every server to the panel: REAL IPs, REAL location, REAL ssh creds,
//      REAL live metrics (measured inside the container via exec).
//   6. Heartbeats every 5s: picks up admin commands (start/stop/rebuild/suspend/unsuspend)
//      and executes them through the runtime.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import * as RT from "../runtime/cherry-runtime.mjs";

const PANEL = process.env.PANEL_URL ?? "http://localhost:3000";
const TOKEN = process.env.AGENT_TOKEN ?? "";
const AGENT_ID = process.env.AGENT_ID ?? `agent-${(process.env.HOSTNAME ?? "host").slice(0, 24)}`;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const FLEET = JSON.parse(fs.readFileSync(path.join(HERE, "..", "data", "fleet.json"), "utf8"));

const args = process.argv.slice(2);
const limitIdx = args.indexOf("--limit");
const LIMIT = limitIdx >= 0 ? Number(args[limitIdx + 1]) : Infinity;
const NO_PROVISION = args.includes("--no-provision");

if (!TOKEN) { console.error("AGENT_TOKEN env required"); process.exit(1); }

const log = (...a) => console.log(`[${new Date().toISOString()}]`, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, url, body) {
  const res = await fetch(`${PANEL}${url}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${await res.text()}`);
  return res.json();
}

// ---------- real host measurements ----------
function sh(cmd, timeoutMs = 30000) {
  return new Promise((resolve) => {
    const p = spawn("bash", ["-c", cmd], { timeout: timeoutMs });
    let out = "";
    p.stdout?.on("data", (d) => { out += d; });
    p.on("close", () => resolve(out.trim()));
    p.on("error", () => resolve(""));
  });
}

async function hostGeo() {
  const raw = await sh(`curl -fsS -m 10 https://ipinfo.io/json 2>/dev/null`);
  try {
    const j = JSON.parse(raw);
    if (j.city && j.country) {
      return { city: String(j.city), country: String(j.country), region: j.region, asn: j.org?.split(" ")?.[0], org: j.org, source: "host-agent" };
    }
  } catch {}
  return null;
}

async function hostIps() {
  const v4 = await sh(`curl -fsS -m 10 -4 https://ifconfig.me 2>/dev/null || curl -fsS -m 10 -4 https://api.ipify.org 2>/dev/null`);
  const v6 = await sh(`curl -fsS -m 10 -6 https://ifconfig.me 2>/dev/null || curl -fsS -m 10 -6 https://api64.ipify.org 2>/dev/null`);
  // dedicated only if the address is actually bound to a local interface
  const ifaceDump = await sh(`ip -o addr show 2>/dev/null`);
  const dedicated = (ip) => Boolean(ip) && ifaceDump.includes(ip);
  return {
    ipv4: v4 || null,
    ipv6: v6 || null,
    ipv4Kind: v4 ? (dedicated(v4) ? "dedicated" : "shared-nat") : null,
    ipv6Kind: v6 ? (dedicated(v6) ? "dedicated" : "shared-nat") : null,
  };
}

async function measureContainer(id) {
  // Real measured metrics INSIDE the container (exec via holder).
  const r = await RT.execInContainer(id, `free -m | awk '/^Mem:/{print $2, $3}'; df -m / | awk 'NR==2{print $2, $3}'; cat /proc/uptime | cut -d' ' -f1; lscpu 2>/dev/null | grep 'Model name' | sed 's/Model name:\\s*//' || true; nproc`, 45000);
  if (!r.ok) return null;
  const lines = String(r.out).trim().split("\n").filter(Boolean);
  const parse = (l) => l.trim().split(/\s+/);
  const mem = lines[0] ? parse(lines[0]) : ["0", "0"];
  const disk = lines[1] ? parse(lines[1]) : ["0", "0"];
  const uptime = lines[2] ? Number(lines[2].trim()) : 0;
  const cpuModel = lines[3] ?? "";
  const nproc = lines[4] ? Number(lines[4].trim()) : 0;
  return {
    ramTotalMb: Number(mem[0]) || 0,
    ramUsedMb: Number(mem[1]) || 0,
    diskTotalGb: Math.round((Number(disk[0]) || 0) / 1024 * 10) / 10,
    diskUsedGb: Math.round((Number(disk[1]) || 0) / 1024 * 10) / 10,
    uptimeSec: Math.round(uptime),
    cpuModel: cpuModel || "(lscpu unavailable)",
    coresMeasured: nproc || 0,
    sampledAt: new Date().toISOString(),
  };
}

async function botProbe(id) {
  const r = await RT.execInContainer(id, `curl -fsS -m 10 https://discord.com/api/v10/gateway >/dev/null 2>&1 && echo GW_OK || echo GW_FAIL; pm2 ls 2>/dev/null | grep -q cherrybot && echo BOT_UP || echo BOT_DOWN; [ -n "$DISCORD_BOT_TOKEN" ] && echo TOK_SET || echo TOK_UNSET`, 45000);
  if (!r.ok) return null;
  return {
    installed: r.out.includes("BOT_UP"),
    gatewayReachable: r.out.includes("GW_OK"),
    tokenConfigured: r.out.includes("TOK_SET"),
    lastCheckedAt: new Date().toISOString(),
  };
}

async function register(serverId, geo, ips) {
  const meta = RT.readMeta(serverId);
  const s = FLEET.servers.find((x) => x.id === serverId);
  const pw = RT.genPassword();
  const ramMb = s.plan.ramGb * 1024;
  const start = await RT.startContainer({
    id: serverId, ipv4: ips.ipv4 ?? "10.77.0.2", ipv6: ips.ipv6 ?? "fd5c:71a3::2",
    ramMb, cpu: Math.min(s.plan.cores, 128), hostname: s.name, sshPassword: pw,
  });
  if (!start.ok) { log(`  ${serverId}: START FAILED — ${start.error ?? JSON.stringify(start)}`); return false; }
  // sshd relay on the host -> container (unique port per container)
  const relayPort = start.sshPort ?? RT.sshPortFor(serverId);
  const stopFile = `/tmp/cherry-relay-${serverId}.stop`;
  spawn("setsid", ["node", path.join(HERE, "..", "runtime", "relay-worker.mjs"), String(relayPort), String(meta?.ipv4 ?? ips.ipv4 ?? "10.77.0.2"), "22", stopFile], {
    detached: true, stdio: "ignore",
  }).unref();
  await sleep(2500);
  const metrics = await measureContainer(serverId);
  const bot = await botProbe(serverId);
  await api("POST", "/api/agent", {
    type: "register",
    agentId: AGENT_ID,
    registration: {
      serverId,
      status: "PROVISIONED",
      ipv4: ips.ipv4, ipv6: ips.ipv6, ipKind: ips.ipv4Kind,
      sshPort: relayPort,
      rootPassword: pw,
      creds: { host: ips.ipv4 ?? "unavailable", port: relayPort, user: "root", password: pw },
      location: geo,
      metrics,
      bot,
    },
  });
  log(`  ${serverId}: registered (ssh :${relayPort}, metrics ${metrics ? "ok" : "unavailable"}, bot ${bot?.installed ? "up" : bot?.gatewayReachable ? "gw-ok" : "probe-failed"})`);
  return true;
}

async function runCommand(cmd) {
  log(`executing ${cmd.action} on ${cmd.serverId}`);
  if (cmd.action === "stop") await RT.stopContainer(cmd.serverId);
  else if (cmd.action === "start") {
    const meta = RT.readMeta(cmd.serverId);
    if (meta) await RT.startContainer({ id: cmd.serverId, ipv4: meta.ipv4, ipv6: meta.ipv6, ramMb: meta.ramMb, cpu: meta.cpu, hostname: meta.hostname, sshPassword: undefined });
    else log(`  ${cmd.serverId}: no local meta — provision first`);
  } else if (cmd.action === "rebuild") {
    const meta = RT.readMeta(cmd.serverId);
    await RT.stopContainer(cmd.serverId).catch(() => {});
    fs.rmSync(RT.containerRoot(cmd.serverId), { recursive: true, force: true });
    if (meta) await RT.startContainer({ id: cmd.serverId, ipv4: meta.ipv4, ipv6: meta.ipv6, ramMb: meta.ramMb, cpu: meta.cpu, hostname: meta.hostname, sshPassword: undefined });
  } else if (cmd.action === "suspend" || cmd.action === "unsuspend") {
    // suspend = stop the container; unsuspend = start it back
    if (cmd.action === "suspend") await RT.stopContainer(cmd.serverId).catch(() => {});
    else {
      const meta = RT.readMeta(cmd.serverId);
      if (meta) await RT.startContainer({ id: cmd.serverId, ipv4: meta.ipv4, ipv6: meta.ipv6, ramMb: meta.ramMb, cpu: meta.cpu, hostname: meta.hostname });
    }
  }
  await api("POST", "/api/agent", { type: "command-result", commandId: cmd.id, ok: true, result: "executed on host " + AGENT_ID });
}

async function main() {
  log(`agent ${AGENT_ID} -> panel ${PANEL}`);
  const geo = await hostGeo();
  const ips = await hostIps();
  log("host location:", geo ? `${geo.city}, ${geo.country} (${geo.org})` : "geo lookup FAILED — location will not be registered (never invented)");
  log("host IPv4:", ips.ipv4 ?? "none", `(${ips.ipv4Kind ?? "-"})`, "| IPv6:", ips.ipv6 ?? "none", `(${ips.ipv6Kind ?? "-"})`);

  if (!NO_PROVISION) {
    const todo = FLEET.servers.slice(0, Math.min(LIMIT, FLEET.servers.length));
    log(`provisioning ${todo.length} containers (lazy rootfs: hardlink clone, fast)...`);
    let ok = 0, fail = 0;
    for (const s of todo) {
      try {
        if (await register(s.id, geo, ips)) ok++; else fail++;
      } catch (e) {
        fail++;
        log(`  ${s.id}: ERROR ${e.message}`);
      }
      await sleep(1500); // stagger
    }
    log(`provisioning done: ok=${ok} fail=${fail}`);
  }

  log("starting heartbeat loop (5s) — Ctrl+C to stop");
  for (;;) {
    try {
      const r = await api("GET", `/api/agent?agentId=${encodeURIComponent(AGENT_ID)}`);
      for (const cmd of r.commands ?? []) await runCommand(cmd);
    } catch (e) {
      log("heartbeat error:", e.message);
    }
    await sleep(5000);
  }
}

main().catch((e) => { console.error("fatal:", e); process.exit(1); });
