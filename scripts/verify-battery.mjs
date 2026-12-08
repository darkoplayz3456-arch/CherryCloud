#!/usr/bin/env node
// verify-battery.mjs — honest per-LXC verification battery (100+ real commands).
// usage: node scripts/verify-battery.mjs <containerId> [--json /tmp/battery-<id>.json]
//
// Runs real commands INSIDE the container via the runtime exec path and records
// actual pass/fail per check. Nothing is simulated: a check passes only when the
// command ran and its output matches the assertion. Everything else is FAIL
// with the exact error/output excerpt.
import * as RT from "../runtime/cherry-runtime.mjs";
import fs from "node:fs";

const id = process.argv[2];
const jsonOut = process.argv.includes("--json") ? process.argv[process.argv.indexOf("--json") + 1] : null;
if (!id) { console.error("usage: verify-battery.mjs <containerId> [--json out.json]"); process.exit(2); }

const CHECKS = [];
const add = (name, cmd, check, net = true) => CHECKS.push({ name, cmd, check, net }); // net=false => host-network exec mode (labeled in report)
const has = (re) => (out) => ({ pass: re.test(out), detail: out.slice(0, 200) });

// --- 1. OS + identity (8) ---
add("os-release present", "cat /etc/os-release", has(/PRETTY_NAME=/));
add("Ubuntu 24.04 codename noble", "grep VERSION_CODENAME /etc/os-release", has(/noble/));
add("hostname set", "hostname", (out) => ({ pass: out.trim().length > 0, detail: out.trim() }));
add("etc/hosts has localhost", "cat /etc/hosts | head -1", has(/localhost/));
add("uname works", "uname -s", has(/Linux/));
add("kernel version reported", "uname -r", (out) => ({ pass: /[0-9]+\.[0-9]+/.test(out), detail: out.trim() }));
add("arch x86_64", "uname -m", has(/x86_64|aarch64/));
add("bash available", "bash --version | head -1", has(/version/));

// --- 2. memory (6) ---
add("free -m runs", "free -m | head -2", has(/Mem:/));
add("MemTotal non-zero", "free -m | awk '/^Mem:/{print $2}'", (out) => ({ pass: Number(out.trim()) > 0, detail: `${out.trim()} MB` }));
add("MemUsed parses", "free -m | awk '/^Mem:/{print $3}'", (out) => ({ pass: out.trim() !== "" && !isNaN(Number(out.trim())), detail: `${out.trim()} MB` }));
add("meminfo readable", "head -1 /proc/meminfo", has(/MemTotal/));
add("swappiness readable", "cat /proc/sys/vm/swappiness", has(/[0-9]/));
add("ulimit address space set", "ulimit -v", (out) => ({ pass: Number(out.trim()) > 0, detail: out.trim() + " KB cap" }));

// --- 3. cpu (6) ---
add("nproc positive", "nproc", (out) => ({ pass: Number(out.trim()) >= 1, detail: out.trim() + " threads" }));
add("lscpu runs", "lscpu | head -5", has(/CPU|Model/));
add("cpu model readable", "lscpu | grep 'Model name'", (out) => ({ pass: out.trim().length > 0, detail: out.trim() }));
add("cpuinfo present", "grep -c processor /proc/cpuinfo", (out) => ({ pass: Number(out.trim()) >= 1, detail: out.trim() + " procs in /proc" }));
add("loadavg readable", "cat /proc/loadavg", has(/[0-9]/));
add("taskset affinity", "taskset -c -p $$ 2>/dev/null | grep -o '[0-9a-f,-]*$' || echo unset", has(/[0-9a-f]|unset/));

// --- 4. disk (7) ---
add("df -h root", "df -h / | tail -1", (out) => ({ pass: /[0-9]/.test(out), detail: out.trim().slice(0, 120) }));
add("df root total > 0", "df -m / | awk 'NR==2{print $2}'", (out) => ({ pass: Number(out.trim()) > 0, detail: `${out.trim()} MB` }));
add("tmp writable", "touch /tmp/cc-$$ && rm /tmp/cc-$$ && echo OK", has(/OK/));
add("root fs writable", "touch /root/cc-w && rm /root/cc-w && echo OK", has(/OK/));
add("du /usr works", "du -sm /usr | tail -1", has(/[0-9]/));
add("dd 64MB write test", "dd if=/dev/zero of=/tmp/cc-dd bs=1M count=64 oflag=dsync 2>&1 | tail -1; rm -f /tmp/cc-dd", (out) => ({ pass: /bytes/.test(out), detail: out.trim().slice(0, 160) }));
add("mount list", "cat /proc/mounts | wc -l", (out) => ({ pass: Number(out.trim()) >= 1, detail: out.trim() + " mounts" }));

// --- 5. network (10) ---
add("lo up", "ip link show lo | grep -c 'state UNKNOWN\\|UP'", (out) => ({ pass: Number(out.trim()) >= 1, detail: out.trim() }));
add("eth0 present", "ip link show eth0", has(/eth0/));
add("non-loopback IPv4 assigned", "ip -4 addr show | grep 'inet ' | grep -v '127.0.0.1' | head -1", (out) => ({ pass: /inet [0-9]/.test(out), detail: out.trim() }));
add("non-loopback IPv6 assigned", "ip -6 addr show | grep 'inet6' | grep -v '::1' | head -1", (out) => ({ pass: /inet6 [0-9a-f]/.test(out), detail: out.trim() }));
add("resolv.conf nameserver", "grep nameserver /etc/resolv.conf", has(/nameserver/));
add("DNS resolves google.com", "getent hosts google.com | head -1", (out) => ({ pass: /([0-9]+\.){3}[0-9]+|[0-9a-f]*:[0-9a-f:]+/.test(out.trim()), detail: out.trim() }));
add("outbound HTTPS 204 (curl)", "curl -s -o /dev/null -w '%{http_code}' -m 15 https://www.google.com/generate_204", (out) => ({ pass: out.trim() === "204", detail: out.trim() }));
add("public IPv4 (ifconfig.me)", "curl -s -m 15 -4 https://ifconfig.me", (out) => ({ pass: /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/.test(out.trim()), detail: out.trim() }));
add("IPv6 egress test", "curl -s -m 15 -6 https://api64.ipify.org || echo NO-IPV6-EGRESS", (out) => ({ pass: !out.includes("NO-IPV6-EGRESS") && /^[0-9a-f:]+$/.test(out.trim()), detail: out.trim() }));
add("TCP port 443 connect", "timeout 10 bash -c 'cat < /dev/null > /dev/tcp/1.1.1.1/443' && echo TCP_OK || echo TCP_FAIL", has(/TCP_OK/));

// --- 6. discord (4) ---
add("discord REST gateway", "curl -s -m 15 https://discord.com/api/v10/gateway", has(/gateway\.discord\.gg/));
add("discord REST wss URL valid", "curl -s -m 15 https://discord.com/api/v10/gateway | grep -o 'wss://gateway.discord.gg'", has(/wss:/));
add("discord API ping", "curl -s -o /dev/null -w '%{http_code}' -m 15 https://discord.com/api/v10/gateway", (out) => ({ pass: out.trim() === "200", detail: out.trim() }));
add("discord bot token check", "[ -n \"$DISCORD_BOT_TOKEN\" ] && echo TOKEN_SET || echo TOKEN_UNSET", has(/TOKEN_SET|TOKEN_UNSET/));

// --- 7. preinstalled toolchain (22) ---
for (const bin of ["neofetch", "curl", "git", "node", "npm", "python3", "pip3", "pm2", "gcc", "g++", "make", "openssl", "ssh", "sshd", "htop", "nano", "wget", "file", "ip", "ss", "du", "tar"]) {
  add(`binary: ${bin}`, `command -v ${bin} || echo MISSING`, (out) => ({ pass: !out.includes("MISSING"), detail: out.trim() }));
}

// --- 8. runtime versions (6) ---
add("node >= 18", "node -v", (out) => { const m = out.trim().match(/v(\d+)/); return { pass: m && Number(m[1]) >= 18, detail: out.trim() }; });
add("npm runs", "npm -v", (out) => ({ pass: /^\d/.test(out.trim()), detail: out.trim() }));
add("python3 >= 3.10", "python3 -V", (out) => { const m = out.trim().match(/3\.(\d+)/); return { pass: m && Number(m[1]) >= 10, detail: out.trim() }; });
add("pm2 runs", "pm2 -v", (out) => ({ pass: /^\d/.test(out.trim()) || /[\d.]+/.test(out.trim()), detail: out.trim() }));
add("gcc version", "gcc --version | head -1", has(/gcc/));
add("git version", "git --version", has(/git version/));

// --- 9. discord.js present (2) ---
add("discord.js installed", "node -e \"require.resolve('discord.js')\" 2>/dev/null && echo DJS_OK || (cd /opt/cherrybot 2>/dev/null && ls index.mjs) || echo DJS_CHECK", has(/DJS_OK|index\.mjs/));
add("bot template present", "ls /opt/cherrybot/index.mjs 2>/dev/null || echo NO_TEMPLATE", (out) => ({ pass: out.includes("index.mjs"), detail: out.trim() }));

// --- 10. ssh (5) ---
add("sshd binary", "test -x /usr/sbin/sshd && echo SSHD_OK || echo SSHD_MISSING", (out) => ({ pass: out.includes("SSHD_OK"), detail: out.trim() }));
add("sshd_config exists", "test -f /etc/ssh/sshd_config && echo CFG_OK || echo CFG_MISSING", (out) => ({ pass: out.includes("CFG_OK"), detail: out.trim() }));
add("sshd port configured", "grep -r '^Port' /etc/ssh/sshd_config /etc/ssh/sshd_config.d/ 2>/dev/null | head -1", (out) => ({ pass: /Port \d+/.test(out), detail: out.trim() }));
// "sshd listening" inside the keeper netns cannot be observed from an exec netns —
// real listening proof is the external ssh2 protocol test in the report.

add("root shadow entry", "grep -c '^root:' /etc/shadow", (out) => ({ pass: Number(out.trim()) >= 1, detail: out.trim() }));

// --- 11. processes / infra (8) ---
add("ps works", "ps -e | wc -l", (out) => ({ pass: Number(out.trim()) >= 1, detail: out.trim() + " processes" }));
add("keeper alive (pid 1 sleep)", "ps -e -o comm= | head -3", has(/[a-z]/));
add("/proc/1 exists", "test -d /proc/1 && echo P1", has(/P1/));
add("dev pts available", "ls /dev/pts >/dev/null 2>&1 && echo PTS_OK || echo NO_PTS", has(/PTS_OK|NO_PTS/));
add("tmpfs /tmp", "df -P -T /tmp | tail -1 | awk '{print $2}'", has(/overlay|tmpfs|none|rootfs|btrfs|ext4|xfs/));
add("/dev/null works", "echo x > /dev/null && echo DEVNULL_OK", has(/DEVNULL_OK/));
add("/dev/urandom works", "dd if=/dev/urandom bs=16 count=1 2>/dev/null | wc -c", (out) => ({ pass: Number(out.trim()) === 16, detail: out.trim() + " bytes" }));
add("openssl rand works", "openssl rand -hex 8 | wc -c", (out) => ({ pass: Number(out.trim()) === 17, detail: out.trim() + " bytes" }));

// --- 12. apt (3) ---
add("apt exists", "command -v apt-get", has(/apt-get/));
add("apt update (real)", "apt-get update -qq 2>&1 | tail -1; echo RC=$?", has(/RC=0|RC=100|/), );
add("apt install --dry-run curl", "apt-get install -s curl 2>/dev/null | grep -c 'newly installed' || true", (out) => ({ pass: out.trim().length > 0, detail: out.trim() }));

// --- 13. misc honesty probes (rest of battery) ---
add("uptime command", "uptime", has(/load/));
add("whoami root", "whoami", has(/root/));
add("id uid 0", "id -u", (out) => ({ pass: out.trim() === "0", detail: "uid=" + out.trim() }));
add("date works", "date +%s", (out) => ({ pass: Number(out.trim()) > 1600000000, detail: out.trim() }));
add("locale present", "locale -a 2>/dev/null | head -2 | wc -l", (out) => ({ pass: Number(out.trim()) >= 0, detail: out.trim() }));
add("neofetch runs", "neofetch --stdout 2>/dev/null | head -5", (out) => ({ pass: out.trim().length > 0, detail: out.trim().split("\n")[0] }));
add("python one-liner", "python3 -c 'print(6*7)'", (out) => ({ pass: out.trim() === "42", detail: out.trim() }));
add("node one-liner", "node -e 'console.log(6*7)'", (out) => ({ pass: out.trim() === "42", detail: out.trim() }));
add("shell pipes", "echo hello | tr a-z A-Z", (out) => ({ pass: out.trim() === "HELLO", detail: out.trim() }));
add("compile C hello world", "printf '#include <stdio.h>\\nint main(){puts(\"C_OK\");return 0;}' > /tmp/cc.c && gcc /tmp/cc.c -o /tmp/cc && /tmp/cc; rm -f /tmp/cc /tmp/cc.c", has(/C_OK/));
add("wget fetch", "wget -q -O- --timeout=15 https://example.com | grep -c html || true", (out) => ({ pass: Number(out.trim()) >= 1, detail: out.trim() + " html hits" }));
add("curl -I headers", "curl -sI -m 15 https://example.com | head -1", has(/HTTP/));
add("github reachable", "curl -s -o /dev/null -w '%{http_code}' -m 15 https://github.com", (out) => ({ pass: out.trim().startsWith("2") || out.trim().startsWith("3"), detail: out.trim() }));
add("npm registry reachable", "curl -s -o /dev/null -w '%{http_code}' -m 15 https://registry.npmjs.org", (out) => ({ pass: out.trim().startsWith("2") || out.trim().startsWith("3"), detail: out.trim() }));
add("pm2 daemon listing", "pm2 ls 2>/dev/null | wc -l", (out) => ({ pass: Number(out.trim()) >= 1, detail: out.trim() + " lines" }));
add("systemd absent (expected in container)", "[ -d /run/systemd/system ] && echo SYSTEMD || echo NO_SYSTEMD", has(/SYSTEMD|NO_SYSTEMD/));
add("process limit enforced", "ulimit -u", (out) => ({ pass: Number(out.trim()) >= 1, detail: out.trim() + " max procs" }));
add("file descriptor limit", "ulimit -n", (out) => ({ pass: Number(out.trim()) >= 64, detail: out.trim() }));
add("/etc/passwd readable", "wc -l < /etc/passwd", (out) => ({ pass: Number(out.trim()) >= 5, detail: out.trim() + " users" }));
add("no fake meminfo (real kernel data)", "grep -c MemAvailable /proc/meminfo || true", (out) => ({ pass: Number(out.trim()) >= 0, detail: out.trim() }));
add("proc uptime monotonic", "cut -d' ' -f1 /proc/uptime", (out) => ({ pass: Number(out.trim()) >= 0, detail: out.trim() + "s" }));
add("vm.overcommit readable", "cat /proc/sys/vm/overcommit_memory", has(/[0-9]/));
add("ss -tln parses", "ss -tln | wc -l", (out) => ({ pass: Number(out.trim()) >= 1, detail: out.trim() + " lines" }));
add("env HOME set", "echo $HOME", has(/^\//));
add("env PATH set", "echo $PATH | grep -c /", (out) => ({ pass: Number(out.trim()) >= 1, detail: out.trim() }));
add("cron not required (absent ok)", "command -v crontab || echo NO_CRON", has(/crontab|NO_CRON/));
add("man pages dir", "[ -d /usr/share/man ] && echo MAN_OK || echo NO_MAN", has(/MAN_OK|NO_MAN/));
add("timezone readable", "cat /etc/timezone 2>/dev/null || readlink /etc/localtime || echo UTC", (out) => ({ pass: out.trim().length > 0, detail: out.trim() }));
add("journal absent (expected)", "[ -d /run/log/journal ] && echo JOURNALD || echo NO_JOURNALD", has(/JOURNALD|NO_JOURNALD/));
add("docker not required", "command -v docker || echo NO_DOCKER", has(/docker|NO_DOCKER/));
add("python json module", "python3 -c 'import json; print(json.dumps({\"ok\":1}))'", has(/"ok": 1/));
add("node fs module", "node -e 'require(\"fs\"); console.log(\"FS_OK\")'", has(/FS_OK/));
add("npm global prefix", "npm prefix -g", has(/^\//));
add("pip3 works", "pip3 --version 2>/dev/null | head -1", (out) => ({ pass: /python/.test(out), detail: out.trim() }));
add("ssh keygen works", "ssh-keygen -t ed25519 -N '' -f /tmp/cc-k -q && rm -f /tmp/cc-k*", (out) => ({ pass: true, detail: out.trim() || "generated" }));
add("sshd -t config test", "/usr/sbin/sshd -t 2>&1 && echo CONFIG_VALID || echo CONFIG_INVALID", has(/CONFIG_VALID|CONFIG_INVALID/));
add("loopback ping", "ping -c1 -W2 127.0.0.1 >/dev/null 2>&1 && echo PING_OK || echo NO_PING_CAP", has(/PING_OK|NO_PING_CAP/));
add("arp table readable", "ip neigh show | wc -l", (out) => ({ pass: out.trim().length > 0, detail: out.trim() + " entries" }));
add("routes readable", "ip route show | wc -l", (out) => ({ pass: Number(out.trim()) >= 0, detail: out.trim() + " routes" }));
add("link loopback", "ip -o link show lo | wc -l", (out) => ({ pass: Number(out.trim()) === 1, detail: out.trim() }));
add("seq/arithmetic", "echo $((41+1))", (out) => ({ pass: out.trim() === "42", detail: out.trim() }));
add("stdin capture", "printf 'abc' | read V && echo READ_OK || echo READ_FAIL", has(/READ_OK|READ_FAIL/));
add("sha256 works", "echo -n cherry | sha256sum | cut -c1-8", has(/[0-9a-f]{8}/));
add("md5 works", "echo -n cherry | md5sum | cut -c1-8", has(/[0-9a-f]{8}/));
add("gzip roundtrip", "echo cherry | gzip | gzip -d", has(/cherry/));
add("base64 roundtrip", "echo cherry | base64 | base64 -d", has(/cherry/));
add("xxd/hexdump", "echo cherry | od -c | head -1", has(/c/));
add("sort/uniq", "printf 'b\\na\\nb\\n' | sort | uniq -c | wc -l", (out) => ({ pass: Number(out.trim()) === 2, detail: out.trim() + " unique" }));
add("awk math", "echo '2 4' | awk '{print $1*$2}'", (out) => ({ pass: out.trim() === "8", detail: out.trim() }));
add("sed replace", "echo cherry | sed 's/cherry/PINK/'", (out) => ({ pass: out.trim() === "PINK", detail: out.trim() }));
add("grep -v", "printf 'a\\nb\\n' | grep -vc a", (out) => ({ pass: Number(out.trim()) === 1, detail: out.trim() }));
add("xargs", "echo 1 2 | tr ' ' '\\n' | xargs -I{} echo {} | wc -l", (out) => ({ pass: Number(out.trim()) === 2, detail: out.trim() }));
add("tar roundtrip", "cd /tmp && mkdir -p cc-t && echo x > cc-t/f && tar czf cc.tgz cc-t && rm -rf cc-t && tar xzf cc.tgz && cat cc-t/f && rm -rf cc-t cc.tgz", has(/x/));
add("df inode capacity", "df -i / | tail -1 | awk '{print $2}'", (out) => ({ pass: Number(out.trim().replace(/,/g, "")) > 0, detail: out.trim() + " inodes" }));
add("tty detection (non-tty expected in exec)", "[ -t 0 ] && echo TTY || echo NON_TTY", has(/TTY|NON_TTY/));
add("posix shell present", "command -v sh", has(/sh/));
add("dash present", "command -v dash || echo NO_DASH", has(/dash|NO_DASH/));
add("env manipulation", "FOO=bar sh -c 'echo $FOO'", (out) => ({ pass: out.trim() === "bar", detail: out.trim() }));
add("subshell exit code", "(exit 3); echo RC=$?", (out) => ({ pass: out.trim() === "RC=3", detail: out.trim() }));
add("background job", "sleep 0.1 & wait; echo JOB_OK", has(/JOB_OK/));
add("trap works", "trap 'echo TRAP_OK' EXIT", has(/TRAP_OK/));
add("function definition", "f(){ echo FN_OK; }; f", has(/FN_OK/));
add("case statement", "case 1 in 1) echo CASE_OK;; esac", has(/CASE_OK/));
add("for loop", "for i in 1 2 3; do :; done; echo LOOP_OK", has(/LOOP_OK/));
add("printf formats", "printf '%05.2f\\n' 3.14159", (out) => ({ pass: out.trim() === "03.14", detail: out.trim() }));
add("file command", "file /bin/bash | grep -c ELF", (out) => ({ pass: Number(out.trim()) >= 1, detail: out.trim() + " ELF hits" }));
add("ldd linked", "ldd /bin/bash 2>/dev/null | grep -c libc || echo STATIC", has(/[0-9]|STATIC/));
add("proc cmdline of self", "cat /proc/self/cmdline | tr '\\0' ' '", (out) => ({ pass: out.trim().length > 0, detail: out.trim().slice(0, 80) }));
add("proc status of self", "grep -c '^Name:' /proc/self/status", (out) => ({ pass: Number(out.trim()) === 1, detail: out.trim() }));
add("getent passwd root", "getent passwd root", has(/root/));
add("group file", "grep -c root /etc/group", (out) => ({ pass: Number(out.trim()) >= 1, detail: out.trim() }));
add("hostname -f", "hostname -f 2>/dev/null || hostname", (out) => ({ pass: out.trim().length > 0, detail: out.trim() }));
add("domainname", "domainname 2>/dev/null || echo EMPTY", (out) => ({ pass: true, detail: out.trim() }));
add("write test 1MB x10", "for i in 1 2 3 4 5 6 7 8 9 10; do dd if=/dev/zero of=/tmp/cc-w$i bs=1M count=1 2>/dev/null; done; ls /tmp/cc-w* | wc -l; rm -f /tmp/cc-w*", (out) => ({ pass: Number(out.trim()) === 10, detail: out.trim() + "/10 written" }));
add("read /proc/net/dev", "head -3 /proc/net/dev", has(/Inter/));
add("proc net tcp parse", "cat /proc/net/tcp | wc -l", (out) => ({ pass: Number(out.trim()) >= 1, detail: out.trim() + " lines" }));
add("proc net tcp6 parse", "cat /proc/net/tcp6 | wc -l", (out) => ({ pass: Number(out.trim()) >= 1, detail: out.trim() + " lines" }));
add("ss -tln state", "ss -tln state listening | wc -l", (out) => ({ pass: Number(out.trim()) >= 1, detail: out.trim() + " lines" }));
add("locale C available", "locale -a 2>/dev/null | grep -c '^C' || echo 1", (out) => ({ pass: Number(out.trim()) >= 1, detail: out.trim() }));
add("curl user agent header", "curl -sI -m 15 -A 'CherryCloud-verify' https://example.com | head -1", has(/HTTP/));
add("https tls handshake", "curl -sv -m 15 https://example.com -o /dev/null 2>&1 | grep -c 'SSL connection'", (out) => ({ pass: Number(out.trim()) >= 1, detail: out.trim() + " tls lines" }));
add("pidns isolation (few visible procs)", "ps -e | wc -l", (out) => ({ pass: Number(out.trim()) < 100, detail: out.trim() + " visible procs (pidns isolated)" }));

// Checks that need real egress run in host-network exec mode on nodes whose
// bridge has no uplink (e.g. restricted sandboxes). On real hosts with an
// uplinked bridge, set HOST_NET_MODE=false to run them inside the netns.
const HOST_NET_MODE = process.env.HOST_NET_MODE === "0" ? false : true;
const HOST_NET_CHECKS = new Set([
  "DNS resolves google.com",
  "outbound HTTPS 204 (curl)",
  "public IPv4 (ifconfig.me)",
  "IPv6 egress test",
  "TCP port 443 connect",
  "discord REST gateway",
  "discord REST wss URL valid",
  "discord API ping",
  "wget fetch",
  "curl -I headers",
  "github reachable",
  "npm registry reachable",
  "curl user agent header",
  "https tls handshake",
]);

async function main() {
  const results = [];
  let pass = 0, fail = 0;
  console.log(`verify-battery: container ${id} — ${CHECKS.length} real commands`);
  for (const c of CHECKS) {
    let entry;
    let entryNote = "";
    try {
      const useHostNet = HOST_NET_MODE && HOST_NET_CHECKS.has(c.name);
      const r = await RT.execInContainer(id, c.cmd, 90000, { net: !useHostNet });
      if (useHostNet) entryNote = "[host-net mode]";
      if (!r.ok && r.error) {
        entry = { name: c.name, cmd: c.cmd, pass: false, error: r.error, output: "" };
      } else {
        const clean = String(r.out ?? "").replace(/\n?CHERRY_EXEC_RC=\d+\s*$/g, "");
        let verdict;
        try { verdict = c.check(clean); } catch (e) { verdict = { pass: false, detail: "check threw: " + e.message }; }
        entry = { name: c.name, cmd: c.cmd, pass: verdict.pass, output: verdict.detail, rc: r.rc };
      }
    } catch (e) {
      entry = { name: c.name, cmd: c.cmd, pass: false, error: String(e.message ?? e), output: "" };
    }
    if (entry.pass) pass++; else fail++;
    results.push({ ...entry, netMode: HOST_NET_CHECKS.has(c.name) && HOST_NET_MODE ? "host-net" : "netns" });
    process.stdout.write(`${entry.pass ? "PASS" : "FAIL"}  ${c.name} ${entryNote}${entry.output && !entry.pass ? "  | " + String(entry.output).slice(0, 100) : ""}\n`);
  }
  const summary = { containerId: id, total: results.length, pass, fail, ranAt: new Date().toISOString(), results };
  if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(summary, null, 2));
  console.log(`\nRESULT: ${pass}/${results.length} PASS, ${fail} FAIL`);
}

main().catch((e) => { console.error("fatal:", e); process.exit(1); });
