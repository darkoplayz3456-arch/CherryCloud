// ws-test.mjs — real end-to-end terminal proof: login -> WS connect -> run commands.
// usage: node scripts/ws-test.mjs [serverId] (default demo-0)
import WebSocket from "ws";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const serverId = process.argv[2] ?? "demo-0";

const loginRes = await fetch(`${BASE}/api/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ username: process.env.ADMIN_USERNAME ?? "REX", password: process.env.ADMIN_PASSWORD ?? "drcatisgoat" }),
});
if (!loginRes.ok) { console.error("login failed:", loginRes.status); process.exit(1); }
const cookie = loginRes.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
console.log("login: ok, session cookie obtained");

const ws = new WebSocket(`ws://localhost:3000/api/terminal?server=${serverId}`, { headers: { cookie } });
let out = "";
const deadline = setTimeout(() => { console.log("--- TIMEOUT ---"); console.log(out); process.exit(1); }, 25000);

ws.on("open", () => {
  console.log(`ws: connected (target ${serverId})`);
  setTimeout(() => ws.send("echo TERMINAL_$((40+2))_OK; whoami; hostname; uname -r; date\n"), 800);
});
ws.on("message", (d, isBin) => {
  out += d.toString("utf8").replace(/\x00/g, "");
  if (out.includes("TERMINAL_42_OK") && out.includes("root")) {
    clearTimeout(deadline);
    console.log("--- terminal output captured ---");
    console.log(out.split("\n").filter((l) => l.trim()).slice(-8).join("\n"));
    console.log("--- RESULT: REAL PTY CONFIRMED ---");
    ws.close();
    process.exit(0);
  }
});
ws.on("error", (e) => { console.log("ws error:", e.message); process.exit(1); });
ws.on("close", (c, r) => { if (out && !out.includes("TERMINAL_42_OK")) { console.log("ws closed early:", c, String(r)); console.log(out.slice(-500)); process.exit(1); } });
