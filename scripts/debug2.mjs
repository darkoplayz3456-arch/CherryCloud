import * as RT from "../runtime/cherry-runtime.mjs";

const checks = [
  ["mounts containing proc", "mount | grep proc | head -4"],
  ["proc listing size", "ls /proc | wc -l"],
  ["ls /proc/1", "cat /proc/1/comm 2>&1"],
  ["treeverse pkg", "ls /usr/share/nodejs/ | grep -i treeverse; ls /usr/share/nodejs/node_modules 2>/dev/null | head -3"],
  ["apt policy treeverse", "apt-cache policy node-treeverse 2>/dev/null | head -4"],
  ["ssh-agent group", "getent group ssh | head -1"],
];
for (const [name, cmd] of checks) {
  const r = await RT.execInContainer("demo-0", cmd, 30000);
  console.log(`=== ${name} ===\n${String(r.out ?? r.error).trim().slice(0, 400)}`);
}
process.exit(0);
