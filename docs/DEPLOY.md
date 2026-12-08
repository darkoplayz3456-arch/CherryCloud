# CherryCloud deployment guide

## Architecture

```
Browser ── Next.js panel (Vercel or self-host) ── REST API
   │
   └── WebSocket /api/terminal ── server.mjs ── fleet-holder.mjs (userns daemon)
                                                   └── keeper.sh (unshare netns+mount+uts+pid)
                                                         └── chroot Ubuntu 24.04 + real sshd
agent/cherry-agent.mjs — runs on YOUR hardware, registers real data, executes commands
```

## Option A: Vercel (panel only — recommended for the UI)

Vercel is serverless: it CANNOT host WebSockets or containers. The panel + REST API
deploy there; terminals connect through the agent origin (Option B) or the panel
runs on your box (Option B full stack).

Deploy (token via env):

```bash
npm i -g vercel
export VERCEL_TOKEN=<vcp token>
vercel deploy --prod --yes --token "$VERCEL_TOKEN"
# then set env vars in the dashboard or:
vercel env add ADMIN_USERNAME production --token "$VERCEL_TOKEN"
vercel env add ADMIN_PASSWORD production --token "$VERCEL_TOKEN"
vercel env add SESSION_SECRET production --token "$VERCEL_TOKEN"
vercel env add AGENT_TOKEN production --token "$VERCEL_TOKEN"
```

Honest limitation (by design): on Vercel, live agent state lives in the instance FS
and survives while instances are warm; it is rebuilt from the next agent heartbeat.
Fleet records (data/fleet.json) are committed and always available. Terminal WS is
served by the agent origin, not by Vercel.

## Option B: full stack on your host (panel + containers + terminals)

```bash
git clone <this repo> cherrycloud && cd cherrycloud
npm install
cp .env.example .env.local  # fill real values
node scripts/generate-fleet.mjs
npm run build
PORT=3000 node server.mjs          # panel + WS + runtime in one process
node agent/cherry-agent.mjs        # second terminal: provisions + registers
```

For public access, the bundled pattern (from the reference infra) is Caddy on :81
reverse-proxying :3000 — or run server.mjs directly on a public interface.

## The agent (real hardware only)

`agent/cherry-agent.mjs`:
1. Geolocates the host via ipinfo.io of its public IP (REAL city/country/ASN).
2. Measures public IPv4 (`curl -4 ifconfig.me`) and IPv6 (`curl -6 ifconfig.me`).
   Labels them `dedicated` (bound to a local interface) or `shared-nat` — honest.
3. Builds the Ubuntu 24.04.5 template once (bootstrap.sh: apt installs neofetch,
   curl, git, nodejs, npm, python3, build-essential, openssh-server, pm2).
4. Creates 100 containers (lazy hardlink-cloned rootfs — fast, disk-cheap) and
   starts their keepers (real netns + veth + sshd per container on a unique port).
5. Registers each with the panel: real IPs, real location, real ssh credentials,
   real measured metrics (free/df/uptime/lscpu inside the container).
6. Heartbeats every 5s; executes admin commands (start/stop/rebuild/suspend).

Per-container sshd is relayed to the host on a unique port (21000-29999 by hash) —
connect from Termius: `ssh root@<host-ip> -p <relayPort>` with the generated password.

## Honest state model

- `UNPROVISIONED` — no container exists. UI shows `—` for IPs/location. No fake data.
- `PROVISIONED` — an agent registered REAL measured values.
- `SUSPENDED` — container stopped by admin; terminal refuses connection.
