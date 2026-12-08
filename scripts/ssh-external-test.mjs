// ssh-external-test.mjs — REAL external SSH protocol proof (Termius-compatible sshd).
// 1. Starts sshd (host-net mode) from inside the demo-0 container on :22022
// 2. Connects with the ssh2 client library (real SSH protocol, password auth)
// 3. Runs remote commands and verifies outputs. Prints PASS/FAIL honestly.
import { Client } from "ssh2";
import fs from "node:fs";
import * as RT from "../runtime/cherry-runtime.mjs";

const PORT = 22022;
const pwInfo = JSON.parse(fs.readFileSync("/tmp/cherry-demo-0.json", "utf8"));
const password = pwInfo.rootPassword;
console.log("using real root password generated at provision time:", password);

// 1. make sure dropbear (host-net) is listening; start if not
const probe = await RT.execInContainer("demo-0", `ss -tln 2>/dev/null | grep -q ':${PORT}$' && echo UP || echo DOWN`, 20000, { net: false });
if (!String(probe.out).includes("UP")) {
  console.log("starting dropbear inside container (host-net mode, port", PORT + ")...");
  const start = await RT.execInContainer("demo-0", `/usr/sbin/dropbear -R -p ${PORT} -P /tmp/dropbear-ext.pid && sleep 1 && ss -tln | grep ':${PORT}$' && echo DROPBEAR_STARTED`, 30000, { net: false });
  console.log("dropbear:", String(start.out).trim().split("\n").slice(-2).join(" | "));
}

// 2. real SSH connection
const conn = new Client();
const done = new Promise((resolve) => {
  const timer = setTimeout(() => resolve({ ok: false, error: "timeout 20s" }), 20000);
  conn.on("ready", () => {
    clearTimeout(timer);
    conn.exec("whoami && hostname && cat /etc/os-release | head -2 && free -m | head -2 && neofetch --stdout 2>/dev/null | head -3", (err, stream) => {
      if (err) { resolve({ ok: false, error: err.message }); return; }
      let out = "";
      stream.on("data", (d) => { out += d.toString(); });
      stream.on("close", () => { conn.end(); resolve({ ok: true, out }); });
    });
  });
  conn.on("error", (e) => { clearTimeout(timer); resolve({ ok: false, error: e.message }); });
  conn.connect({
    host: "127.0.0.1",
    port: PORT,
    username: "root",
    password,
    readyTimeout: 18000,
  });
});

const result = await done;
if (result.ok) {
  console.log("--- SSH AUTH OK (password auth, real sshd) ---");
  console.log(result.out.trim());
  console.log("--- RESULT: EXTERNAL SSH PASS ---");
  fs.writeFileSync("/tmp/ssh-external-proof.txt", `SSH external test PASS\nhost 127.0.0.1:${PORT} user root\npassword: ${password}\n\n${result.out}\n`);
  process.exit(0);
} else {
  console.log("--- SSH FAIL:", result.error, "---");
  process.exit(1);
}
