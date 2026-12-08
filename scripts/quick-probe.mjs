import * as RT from "../runtime/cherry-runtime.mjs";

const ps = await RT.execInContainer("demo-0", "ps -e | wc -l");
console.log("ps:", ps.ok, JSON.stringify(String(ps.out).trim().slice(0, 60)));
const npm = await RT.execInContainer("demo-0", "npm -v 2>&1 | head -3");
console.log("npm:", npm.ok, JSON.stringify(String(npm.out).trim().slice(0, 300)));
const awk = await RT.execInContainer("demo-0", "free -m | awk '/^Mem:/{print $2}'");
console.log("awk Mem:", awk.ok, JSON.stringify(String(awk.out).trim().slice(0, 100)));
const nodejs = await RT.execInContainer("demo-0", "node -e 'console.log(6*7)'");
console.log("node:", nodejs.ok, JSON.stringify(String(nodejs.out).trim().slice(0, 80)));
const ip = await RT.execInContainer("demo-0", "ip -4 addr show | grep 'inet ' | grep -v 127.0.0.1");
console.log("plan ip:", ip.ok, JSON.stringify(String(ip.out).trim().slice(0, 80)));
process.exit(0);
