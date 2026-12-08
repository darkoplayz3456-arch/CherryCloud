// sshd-debug-flow.mjs — start a logging sshd in demo-0 (host-net), attempt ssh2
// auth, dump the sshd debug log. One script, no inline quoting pain.
import { Client } from "ssh2";
import fs from "node:fs";
import * as RT from "../runtime/cherry-runtime.mjs";

await RT.ensureHolder().catch((e) => console.log("ensureHolder:", e.message));
const pw = JSON.parse(fs.readFileSync("/tmp/cherry-demo-0.json", "utf8")).rootPassword;

// kill any previous debug sshd by pid file (no pkill patterns — they match wrappers)
await RT.execInContainer("demo-0", "for f in /tmp/sshd-dbg2.pid /tmp/sshd-ext.pid; do [ -f $f ] && kill $(cat $f) 2>/dev/null; true; done; sleep 0.3; /usr/sbin/sshd -ddd -p 22022 -E /tmp/sshd-dbg2.log -oPidFile=/tmp/sshd-dbg2.pid && echo STARTED", 30000, { net: false })
  .then((r) => console.log("sshd start:", String(r.out).trim().split("\n").slice(-2).join(" | ")))
  .catch((e) => console.log("sshd start err:", e.message));

await new Promise((r) => setTimeout(r, 1200));

const res = await new Promise((resolve) => {
  const c = new Client();
  const timer = setTimeout(() => { c.end(); resolve({ ok: false, error: "timeout" }); }, 15000);
  c.on("error", (e) => { clearTimeout(timer); resolve({ ok: false, error: e.message }); });
  c.on("ready", () => {
    clearTimeout(timer);
    c.exec("whoami && hostname && head -2 /etc/os-release && free -m | head -2", (err, stream) => {
      if (err) { c.end(); resolve({ ok: false, error: err.message }); return; }
      let out = "";
      stream.on("data", (d) => { out += d.toString(); });
      stream.on("close", () => { c.end(); resolve({ ok: true, out }); });
    });
  });
  c.connect({ host: "127.0.0.1", port: 22022, username: "root", password: pw, readyTimeout: 12000 });
});
console.log(res.ok ? `SSH AUTH OK\n${res.out.trim()}` : `SSH FAIL: ${res.error}`);

const log = await RT.execInContainer("demo-0", "tail -16 /tmp/sshd-dbg2.log", 20000, { net: false });
console.log("--- sshd log tail ---");
console.log(String(log.out).trim().split("\n").slice(-12).join("\n"));
process.exit(res.ok ? 0 : 1);
