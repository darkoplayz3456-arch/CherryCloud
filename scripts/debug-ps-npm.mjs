import * as RT from "../runtime/cherry-runtime.mjs";

const checks = [
  ["proc/self stat", "cat /proc/self/stat | head -1 | cut -c1-60"],
  ["ldd ps", "ldd /usr/bin/ps 2>&1 | head -4"],
  ["ps direct", "/usr/bin/ps -e 2>&1 | head -3"],
  ["npm cli error", "npm -v 2>&1 | head -12"],
  ["node prefix", "node -p process.version"],
  ["dpkg audit", "dpkg --audit 2>&1 | head -6"],
  ["ls /usr/bin/ps", "ls -la /usr/bin/ps; file /usr/bin/ps | cut -c1-80"],
];
for (const [name, cmd] of checks) {
  const r = await RT.execInContainer("demo-0", cmd, 30000);
  console.log(`=== ${name} ===\n${String(r.out ?? r.error).trim().slice(0, 500).split("\n").slice(0, 12).join("\n")}`);
}
process.exit(0);
