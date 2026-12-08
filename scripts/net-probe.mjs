// net-probe.mjs — real network reachability test from INSIDE demo-0.
import * as RT from "../runtime/cherry-runtime.mjs";

const cmds = [
  ["lo + eth0", "ip -br addr | head -5"],
  ["routes", "ip route show | head -6"],
  ["ping veth peer gateway (br0)", "ping -c1 -W2 10.77.0.1 2>&1 | tail -1"],
  ["curl host endpoint via br0", "curl -s -m 8 -o /dev/null -w '%{http_code}' http://10.77.0.1:80 2>&1 || echo UNREACH"],
  ["curl internet v4", "curl -s -m 8 https://ifconfig.me 2>&1 | head -1 || true"],
  ["curl discord REST", "curl -s -m 8 https://discord.com/api/v10/gateway 2>&1 | head -1 || true"],
  ["DNS", "getent hosts discord.com | head -1 || echo DNS_FAIL"],
];
for (const [name, cmd] of cmds) {
  const r = await RT.execInContainer("demo-0", cmd, 30000);
  console.log(`[${name}] rc=${r.rc} -> ${(String(r.out ?? r.error ?? "").trim().split("\n").slice(-2).join(" | ")).slice(0, 160)}`);
}
process.exit(0);
