#!/usr/bin/env node
// fleet-holder.mjs — privileged helper, run inside its own user namespace:
//   unshare --user --map-root-user --fork node fleet-holder.mjs
//
// Ported from the proven Zencloud fleet-holder (real infra) with CherryCloud changes:
//   * paths parameterized via CHERRY_BASE
//   * NO fake /proc: real proc is mounted inside the container's pid namespace.
//     Plan RAM is enforced with ulimit -v; measured values are reported honestly.
//   * root password delivered via a 0600 file instead of AES meta decryption.
//
// Control protocol: JSON lines over unix socket /tmp/cherrycloud-holder.sock
// Ops: ping | ensureBridge | startVps | stopVps | listKeepers | exec | session
import net from "node:net";
import fs from "node:fs";
import { spawn, execSync } from "node:child_process";

const BASE = process.env.CHERRY_BASE ?? "/home/z/my-project/cherry-infra";
const INSTANCES = `${BASE}/instances`;
const KEEPER = `${BASE}/keeper.sh`;
const RELAY_SRC = process.env.CHERRY_RUNTIME_DIR ?? "/home/z/my-project/cherrycloud/runtime";
const SOCK = "/tmp/cherrycloud-holder.sock";
const BRIDGE_PID_FILE = "/tmp/cherrycloud-bridge.pid";
const LOG = "/tmp/cherrycloud-holder.log";

let bridgePid = null;
const keepers = new Map(); // id -> { pid, wrapperPid, root, ready, startedAt, sshPort }

function log(...args) {
  try { fs.appendFileSync(LOG, `[${new Date().toISOString()}] ${args.join(" ")}\n`); } catch {}
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function alive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}
function sh(cmd, timeoutMs = 8000) {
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
function readProcCmdline(pid) {
  try { return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").join(" "); } catch { return ""; }
}
function collectTree(rootPid) {
  const out = [];
  const byPpid = new Map();
  try {
    for (const d of fs.readdirSync("/proc")) {
      if (!/^\d+$/.test(d)) continue;
      const p = parseInt(d, 10);
      let pp = null;
      try {
        const stat = fs.readFileSync(`/proc/${p}/stat`, "utf8");
        const m = stat.match(/\) \S+ (\d+)/);
        if (m) pp = parseInt(m[1], 10);
      } catch { continue; }
      if (pp == null) continue;
      const arr = byPpid.get(pp) ?? [];
      arr.push(p);
      byPpid.set(pp, arr);
    }
  } catch {}
  const queue = [rootPid];
  while (queue.length) {
    const cur = queue.shift();
    for (const k of byPpid.get(cur) ?? []) { out.push(k); queue.push(k); }
  }
  return out;
}
function killTree(pid, sig = "SIGKILL") {
  for (const p of [pid, ...collectTree(pid)]) {
    try { process.kill(p, sig); } catch {}
  }
}
function findVpsPidsById(id) {
  const res = [];
  try {
    for (const d of fs.readdirSync("/proc")) {
      if (!/^\d+$/.test(d)) continue;
      const p = parseInt(d, 10);
      if (p === process.pid) continue;
      try {
        const env = fs.readFileSync(`/proc/${p}/environ`, "utf8");
        if (env.split("\0").includes("CHERRY_ID=" + id)) res.push(p);
      } catch {}
    }
  } catch {}
  return res;
}
function findChildPid(wrapperPid) {
  for (const p of collectTree(wrapperPid)) {
    const cl = readProcCmdline(p);
    if (cl.includes("keeper.sh") || cl.includes("sleep infinity")) return p;
  }
  return null;
}
export function sshPortFor(id) {
  let h = 5381;
  for (let i = 0; i < id.length; i++) h = (Math.imul(h, 33) + id.charCodeAt(i)) | 0;
  return 21000 + Math.abs(h) % 9000;
}
function tailFile(path, lines = 6) {
  try {
    const arr = fs.readFileSync(path, "utf8").trimEnd().split("\n");
    return arr.slice(Math.max(0, arr.length - lines)).join("\n");
  } catch { return "(no log)"; }
}

// ---------------- bridge netns (shared L2 for all containers) ----------------
const BRIDGE_SCRIPT = `
mkdir -p /run/netns
ip link add br0 type bridge 2>/dev/null || true
ip addr add 10.77.0.1/16 dev br0 2>/dev/null || true
ip -6 addr add fd5c:71a3::1/48 dev br0 2>/dev/null || true
ip link set br0 up 2>/dev/null || true
echo 1 > /proc/sys/net/ipv4/conf/br0/proxy_arp 2>/dev/null || true
echo 1 > /proc/sys/net/ipv6/conf/br0/proxy_ndp 2>/dev/null || true
echo $$ > ${BRIDGE_PID_FILE}
exec sleep infinity
`;

async function ensureBridge() {
  if (bridgePid && alive(bridgePid)) return { ok: true, bridgePid };
  try {
    const p = parseInt(fs.readFileSync(BRIDGE_PID_FILE, "utf8").trim(), 10);
    if (p > 0 && alive(p)) {
      const probe = await sh(`nsenter -t ${p} -n ip link show br0 2>&1 | head -2`, 6000);
      if (probe.out.includes("br0")) { bridgePid = p; log("bridge reused pid=" + p); return { ok: true, bridgePid: p }; }
    }
  } catch {}
  try { fs.unlinkSync(BRIDGE_PID_FILE); } catch {}
  const child = spawn("unshare", ["--net", "--fork", "bash", "-c", BRIDGE_SCRIPT], { stdio: "ignore" });
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    try {
      const p = parseInt(fs.readFileSync(BRIDGE_PID_FILE, "utf8").trim(), 10);
      if (p > 0 && alive(p)) { bridgePid = p; log("bridge ready pid=" + p); return { ok: true, bridgePid: p }; }
    } catch {}
    if (child.exitCode !== null && child.exitCode !== undefined) break;
  }
  return { ok: false, error: "bridge pidfile timeout after 10s" };
}

async function enslaveWithRetry(peer, bp) {
  for (let i = 0; i < 5; i++) {
    const r = await sh(
      `nsenter -t ${bp} -n ip link set ${peer} master br0 && nsenter -t ${bp} -n ip link set ${peer} up && echo ENSLAVED_${peer}`
    );
    if (r.out.includes("ENSLAVED_" + peer)) return true;
    await sleep(300);
  }
  return false;
}

// ---------------- start / stop ----------------
async function startVps(a) {
  const { id, root, ipv4, ipv6, ramMb, cpu, hostname, sshPassword, sshPort } = a;
  for (const [k, v] of Object.entries({ id, root, ipv4, ipv6, ramMb, cpu, hostname })) {
    if (v === undefined || v === null || v === "") return { ok: false, error: `startVps missing field: ${k}` };
  }
  const br = await ensureBridge();
  if (!br.ok) return { ok: false, error: "bridge unavailable: " + br.error };
  const share = `${INSTANCES}/${id}/share`;
  fs.mkdirSync(share, { recursive: true });
  fs.mkdirSync(String(root), { recursive: true });
  try { fs.unlinkSync(`${share}/relay-worker.mjs`); } catch {}
  try { fs.copyFileSync(`${RELAY_SRC}/relay-worker.mjs`, `${share}/relay-worker.mjs`); } catch {}
  // root password file (0600) — keeper hashes it into /etc/shadow
  const pwFile = `${INSTANCES}/${id}/.sshpw`;
  if (sshPassword) {
    fs.writeFileSync(pwFile, String(sshPassword) + "\n", { mode: 0o600 });
  }
  if (keepers.has(id)) {
    const old = keepers.get(id);
    killTree(old.wrapperPid, "SIGKILL");
    keepers.delete(id);
  }
  const readyFile = `/tmp/cherrycloud-vps-${id}.ready`;
  try { fs.unlinkSync(readyFile); } catch {}
  const env = { ...process.env };
  env.CHERRY_ROOT = String(root);
  env.CHERRY_ID = String(id);
  env.CHERRY_IPV4 = String(ipv4);
  env.CHERRY_IPV6 = String(ipv6);
  env.CHERRY_RAMMB = String(ramMb);
  env.CHERRY_CPU = String(cpu);
  env.CHERRY_HOSTNAME = String(hostname);
  env.CHERRY_SSH_PORT = String(sshPort ?? sshPortFor(String(id)));
  env.CHERRY_BRIDGE_PID = String(br.bridgePid);
  log("startVps", id, "root=" + root, "ipv4=" + ipv4, "ipv6=" + ipv6, "bridgePid=" + br.bridgePid, "sshPort=" + env.CHERRY_SSH_PORT);
  const child = spawn("unshare", ["--net", "--mount", "--uts", "--pid", "--fork", "bash", KEEPER], { env, stdio: "ignore" });
  const wrapperPid = child.pid;
  let keeperPid = wrapperPid;
  let ready = false;
  for (let i = 0; i < 50; i++) {
    await sleep(300);
    if (fs.existsSync(readyFile)) { ready = true; break; }
    if (child.exitCode !== null && child.exitCode !== undefined) break;
  }
  const real = findChildPid(wrapperPid);
  if (real) keeperPid = real;
  keepers.set(id, { pid: keeperPid, wrapperPid, root: String(root), ready, startedAt: Date.now(), sshPort: Number(env.CHERRY_SSH_PORT) });
  if (!ready) {
    return { ok: false, id, keeperPid, ready: false, error: `keeper not ready within 15s (wrapper exit=${child.exitCode})`, keeperLogTail: tailFile(`/tmp/keeper-${id}.log`, 8) };
  }
  log("startVps ready", id, "keeperPid=" + keeperPid);
  return { ok: true, id, keeperPid, ready: true, sshPort: Number(env.CHERRY_SSH_PORT) };
}

async function stopVps(a) {
  const id = a.id;
  if (!id) return { ok: false, error: "stopVps missing id" };
  const k = keepers.get(id);
  const targets = new Set();
  if (k) { targets.add(k.pid); targets.add(k.wrapperPid); }
  for (const p of findVpsPidsById(id)) targets.add(p);
  if (targets.size === 0) {
    try { fs.unlinkSync(`/tmp/cherrycloud-vps-${id}.ready`); } catch {}
    keepers.delete(id);
    return { ok: true, id, stopped: false, note: `no tracked processes for ${id}` };
  }
  for (const p of targets) { if (alive(p)) { try { process.kill(p, "SIGTERM"); } catch {} } }
  await sleep(700);
  for (const p of targets) { if (alive(p)) { try { process.kill(p, "SIGKILL"); } catch {} } }
  killTree(k ? k.wrapperPid : [...targets][0], "SIGKILL");
  try { fs.unlinkSync(`/tmp/cherrycloud-vps-${id}.ready`); } catch {}
  keepers.delete(id);
  log("stopVps", id, "targets=" + [...targets].join(","));
  return { ok: true, id, stopped: true, targets: [...targets] };
}

// ---------------- exec / session (PTY inside container namespaces) ----------------
function buildShellScript(p) {
  const cmdEsc = String(p.cmd ?? "").replace(/'/g, "'\\''"); // keep user quoting intact inside the -lc wrapper
  return `set -u
MODE='${p.mode}'
NETMODE='${p.netMode ?? "netns"}'
INSTANCES_DIR='${INSTANCES}'
ROOT='${p.root}'
IPV4='${p.ipv4}'
IPV6='${p.ipv6}'
RAMMB=${p.ramMb}
CPU=${p.cpu}
HN='${p.hostname}'
BRIDGE_PID=${p.bridgePid}
PEER='${p.peer}'
VETH4='${p.v4}'
VETH6='${p.v6}'
mkdir -p $ROOT/dev $ROOT/proc $ROOT/sys $ROOT/tmp $ROOT/etc $ROOT/.share $ROOT/run/sshd $ROOT/var/run/sshd $ROOT/var/log
mkdir -p "$INSTANCES_DIR/${p.id}/share" 2>/dev/null || true
echo "$HN" > $ROOT/etc/hostname
hostname "$HN" 2>/dev/null || true
cat > $ROOT/etc/hosts <<HOSTS
127.0.0.1 localhost
127.0.1.1 $HN
$IPV4 $HN
$IPV6 $HN
::1 localhost ip6-localhost ip6-loopback
ff02::1 ip6-allnodes
ff02::2 ip6-allrouters
HOSTS
# --- real network: netns mode bridges via veth; host mode shares the host stack ---
if [ "$NETMODE" != "host" ]; then
ip link set lo up 2>/dev/null || true
# plan IP on a dummy interface; if the kernel lacks the dummy module, fall back to lo
ip link add eth0 type dummy 2>/dev/null || true
if ! ip link show eth0 >/dev/null 2>&1; then
  ip addr add $IPV4/32 dev lo 2>/dev/null || true
  ip addr add $IPV6/128 dev lo nodad 2>/dev/null || true
fi
ip addr add $IPV4/32 dev eth0 2>/dev/null || true
ip addr add $IPV6/128 dev eth0 nodad 2>/dev/null || true
ip link set eth0 up 2>/dev/null || true
ip link add vethc type veth peer name $PEER 2>/dev/null || true
ip link set $PEER netns $BRIDGE_PID 2>/dev/null || true
ip link set vethc up 2>/dev/null || true
sysctl -w net.ipv6.conf.all.accept_dad=0 >/dev/null 2>&1 || true
ip addr add $VETH4/24 dev vethc 2>/dev/null || true
ip addr add $VETH6/128 dev vethc nodad 2>/dev/null || true
ip route add 10.77.0.0/16 dev vethc scope link 2>/dev/null || true
ip route add default dev vethc scope link 2>/dev/null || true
ip -6 route add fd5c:71a3::/48 dev vethc scope link 2>/dev/null || true
ip -6 route add default dev vethc scope link 2>/dev/null || true
else
# host-net mode: the container rootfs shares the host network namespace
# (verification labels any egress results obtained this way)
:
fi
# --- mounts: /dev rbind + REAL /proc (no fake plan files in CherryCloud) ---
mount --rbind /dev $ROOT/dev 2>/dev/null || true
mount --make-rslave $ROOT/dev 2>/dev/null || true
mount -t proc proc $ROOT/proc 2>/dev/null || mount --rbind /proc $ROOT/proc 2>/dev/null || true
mkdir -p $INSTANCES_DIR/${p.id}/share 2>/dev/null || true
mount --bind $INSTANCES_DIR/${p.id}/share $ROOT/.share 2>/dev/null || true
ulimit -v $((RAMMB*1024)) 2>/dev/null || true
ulimit -u $((CPU*512)) 2>/dev/null || true
if [ "$CPU" -ge 1 ] 2>/dev/null; then taskset -c "$(seq -s, 0 $((CPU-1)))" $$ >/dev/null 2>&1 || true; fi
cd /
if [ "$MODE" = "session" ]; then
  [ -z "$TERM" ] && TERM=xterm-256color
  export TERM
  exec script -qfc "chroot $ROOT /bin/bash -l" /dev/null
fi
out=$(chroot $ROOT /bin/bash -lc '${cmdEsc}' 2>&1); rc=$?
echo "$out"
echo CHERRY_EXEC_RC=$rc
`;
}
const INSTANCES_DIR = INSTANCES; // referenced by buildShellScript

function stripNul(d) {
  if (d.indexOf(0) < 0) return d;
  const out = Buffer.alloc(d.length);
  let n = 0;
  for (let i = 0; i < d.length; i++) if (d[i] !== 0) out[n++] = d[i];
  return out.subarray(0, n);
}

function sessionOp(a, sock) {
  const id = String(a.id ?? "adhoc");
  for (const k of ["root", "ipv4", "ipv6", "ramMb", "cpu", "hostname"]) {
    if (a[k] === undefined || a[k] === null || a[k] === "") return { ok: false, error: "session missing field: " + k };
  }
  ensureBridge().then((br) => {
    if (!br.ok) { try { sock.write(JSON.stringify({ ok: false, error: br.error }) + "\n"); sock.end(); } catch {} return; }
    const peer = "peer-x" + Math.floor(Math.random() * 100000);
    const v4 = `10.78.${2 + Math.floor(Math.random() * 253)}.${2 + Math.floor(Math.random() * 253)}`;
    const v6 = "fd5c:71a3:ffff::" + Math.floor(Math.random() * 0xffff).toString(16);
    const script = buildShellScript({
      id, root: String(a.root), ipv4: String(a.ipv4), ipv6: String(a.ipv6),
      ramMb: Number(a.ramMb), cpu: Number(a.cpu), hostname: String(a.hostname),
      cmd: "", peer, v4, v6, mode: "session",
    });
    log("session", id, "peer=" + peer, "v4=" + v4, "v6=" + v6);
    const child = spawn("unshare", ["--net", "--mount", "--uts", "--pid", "--fork", "bash", "-c", script], { stdio: ["pipe", "pipe", "pipe"] });
    const sessionPid = child.pid;
    setTimeout(() => { enslaveWithRetry(peer, br.bridgePid).then((ok) => log("session enslave " + peer + " ok=" + ok)); }, 400);
    let rawOn = false;
    const outBuf = [];
    const inBuf = [];
    sock.rawMode = true; // stop the JSON-line parser from touching terminal bytes
    child.stdout?.on("data", (d) => { const b = stripNul(d); if (rawOn) { try { sock.write(b); } catch {} } else outBuf.push(b); });
    child.stderr?.on("data", (d) => { const b = stripNul(d); if (rawOn) { try { sock.write(b); } catch {} } else outBuf.push(b); });
    child.on("exit", (rc) => {
      if (rawOn) { try { sock.write("\r\n\x1b[38;5;203m[session ended]\x1b[0m\r\n"); sock.end(); } catch {} }
      else outBuf.push(Buffer.from("\r\n[session ended]\r\n"));
      log("session exit", id, "rc=" + rc);
    });
    sock.on("data", (d) => {
      if (rawOn) { try { child.stdin?.write(d); } catch {} } else inBuf.push(d);
    });
    sock.on("close", () => { try { child.kill("SIGKILL"); } catch {} });
    // flip to raw right after the first JSON reply line was written by the caller
    setTimeout(() => {
      rawOn = true;
      const head = Buffer.from(`\r\n\x1b[38;5;205mCherryCloud PTY connected (session pid ${sessionPid})\x1b[0m\r\n\r\n`);
      try { sock.write(head); } catch {}
      for (const b of outBuf) { try { sock.write(b); } catch {} }
      outBuf.length = 0;
      for (const b of inBuf) { try { child.stdin?.write(b); } catch {} }
      inBuf.length = 0;
    }, 250);
    sock.write(JSON.stringify({ ok: true, id, sessionPid }) + "\n");
  });
  return null; // response is async
}

async function execOp(a) {
  const id = String(a.id ?? "adhoc");
  for (const k of ["root", "ipv4", "ipv6", "ramMb", "cpu", "hostname", "cmd"]) {
    if (a[k] === undefined || a[k] === null || a[k] === "") return { ok: false, error: "exec missing field: " + k };
  }
  // netMode: "netns" (default) = isolated netns via bridge; "host" = share the host
  // network stack (used when the node has no uplink for its bridge, e.g. restricted
  // sandboxes — egress checks are honestly labeled in verification reports).
  const netMode = a.net === false ? "host" : "netns";
  let br = { ok: true, bridgePid: 0 };
  if (netMode === "netns") {
    br = await ensureBridge();
    if (!br.ok) return { ok: false, error: "bridge unavailable: " + br.error };
  }
  const peer = netMode === "netns" ? "peer-e" + Math.floor(Math.random() * 100000) : "none";
  const v4 = `10.78.${2 + Math.floor(Math.random() * 253)}.${2 + Math.floor(Math.random() * 253)}`;
  const v6 = "fd5c:71a3:ffff::" + Math.floor(Math.random() * 0xffff).toString(16);
  const script = buildShellScript({
    id, root: String(a.root), ipv4: String(a.ipv4), ipv6: String(a.ipv6),
    ramMb: Number(a.ramMb), cpu: Number(a.cpu), hostname: String(a.hostname),
    cmd: String(a.cmd), peer, v4, v6, mode: "exec", netMode,
  });
  // NOTE: no --pid here. Restricted kernels (this sandbox included) refuse fresh
  // proc mounts inside user namespaces; without a pid-owned /proc, ps et al would
  // see the node's pid space anyway. Mount/uts/net isolation is still enforced.
  const unshareArgs = netMode === "netns" ? ["--net", "--mount", "--uts", "--fork"] : ["--mount", "--uts", "--fork"];
  const child = spawn("unshare", [...unshareArgs, "bash", "-c", script], { stdio: ["ignore", "pipe", "pipe"] });
  const enslave = netMode === "netns" ? setTimeout(() => { enslaveWithRetry(peer, br.bridgePid).then((ok) => log("exec enslave " + peer + " ok=" + ok)); }, 400) : null;
  let out = "", err = "";
  child.stdout?.on("data", (d) => { out += d; });
  child.stderr?.on("data", (d) => { err += d; });
  const rc = await new Promise((resolve) => {
    const t = setTimeout(() => { try { child.kill("SIGKILL"); } catch {} resolve(124); }, a.timeoutMs ?? 120000);
    child.on("exit", (code) => { if (enslave) clearTimeout(enslave); resolve(code ?? 0); });
  });
  return { ok: rc === 0, id, rc, out, err, netMode };
}

function listKeepers() {
  const arr = [];
  for (const [id, k] of keepers.entries()) {
    arr.push({ id, pid: k.pid, alive: alive(k.pid), ready: k.ready, startedAt: new Date(k.startedAt).toISOString(), sshPort: k.sshPort });
  }
  return arr;
}

// ---------------- control socket ----------------
function handleLine(req, sock) {
  let resp;
  const op = req?.op;
  switch (op) {
    case "ping": resp = { ok: true, pid: process.pid, keepers: keepers.size }; break;
    case "ensureBridge": return ensureBridge().then((r) => sock.write(JSON.stringify(r) + "\n"));
    case "startVps": return startVps(req).then((r) => sock.write(JSON.stringify(r) + "\n"));
    case "stopVps": return stopVps(req).then((r) => sock.write(JSON.stringify(r) + "\n"));
    case "listKeepers": resp = { ok: true, keepers: listKeepers() }; break;
    case "exec": return execOp(req).then((r) => sock.write(JSON.stringify(r) + "\n"));
    case "session": {
      const r = sessionOp(req, sock);
      if (r) sock.write(JSON.stringify(r) + "\n");
      return; // async / raw mode
    }
    default: resp = { ok: false, error: "unknown op " + op };
  }
  sock.write(JSON.stringify(resp) + "\n");
}

function main() {
  try { fs.unlinkSync(SOCK); } catch {}
  const server = net.createServer((sock) => {
    let buf = "";
    sock.on("data", (d) => {
      if (sock.rawMode) return; // raw byte bridge is owned by the session pump
      buf += d.toString("utf8");
      let idx;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 1);
        if (!line.trim()) continue;
        try { handleLine(JSON.parse(line), sock); } catch (e) {
          if (!sock.rawMode) {
            try { sock.write(JSON.stringify({ ok: false, error: String(e) }) + "\n"); } catch {}
          }
        }
      }
    });
  });
  server.listen(SOCK, () => log("holder listening on", SOCK, "pid", process.pid));
}

main();
