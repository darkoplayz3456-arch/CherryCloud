#!/usr/bin/env node
// relay-worker.mjs — minimal TCP relay: listen on hostPort, pipe to targetHost:targetPort.
// usage: node relay-worker.mjs <listenPort> <targetHost> <targetPort> [stopfile]
// Used to publish each container's sshd on a real host port (Termius-compatible).
import net from "node:net";
import fs from "node:fs";

const [, , listenPort, targetHost, targetPort, stopFile] = process.argv;
if (!listenPort || !targetHost || !targetPort) {
  console.error("usage: relay-worker.mjs <listenPort> <targetHost> <targetPort> [stopfile]");
  process.exit(1);
}

const server = net.createServer((client) => {
  const upstream = net.connect(Number(targetPort), targetHost);
  client.on("data", (d) => upstream.write(d));
  upstream.on("data", (d) => client.write(d));
  const bye = () => { try { client.destroy(); } catch {} try { upstream.destroy(); } catch {} };
  client.on("error", bye); client.on("close", bye);
  upstream.on("error", bye); upstream.on("close", bye);
});
server.listen(Number(listenPort), "0.0.0.0", () => {
  console.log(`[relay] :${listenPort} -> ${targetHost}:${targetPort}`);
});
if (stopFile) {
  setInterval(() => {
    if (fs.existsSync(stopFile)) { server.close(); process.exit(0); }
  }, 3000);
}
