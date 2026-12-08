// rebuild-demo.mjs — stop demo-0, wipe its rootfs, re-materialize from the
// provisioned template, restart keeper. usage: node scripts/rebuild-demo.mjs [id]
import * as RT from "../runtime/cherry-runtime.mjs";
import fs from "node:fs";

const id = process.argv[2] ?? "demo-0";
console.log("stopping", id, "...");
await RT.ensureHolder();
const stop = await RT.stopContainer(id);
console.log("stop:", stop.ok ?? stop);
fs.rmSync(RT.containerRoot(id), { recursive: true, force: true });
const pw = RT.genPassword();
console.log("restarting", id, "...");
const r = await RT.startContainer({ id, ipv4: "10.77.0.9", ipv6: "fd5c:71a3::9", ramMb: 1024, cpu: 1, hostname: id, sshPassword: pw });
fs.writeFileSync("/tmp/cherry-demo-0.json", JSON.stringify({ ...r, rootPassword: pw }, null, 2));
console.log(JSON.stringify({ ok: r.ok, keeperPid: r.keeperPid, ready: r.ready, sshPort: r.sshPort }));
if (!r.ok) { console.log("error:", r.error, r.keeperLogTail); process.exit(1); }
