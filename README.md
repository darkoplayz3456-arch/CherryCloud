# CherryCloud

Real LXC VPS hosting platform. Hot pink on near-black. Zero simulation, zero fake data.

## What is real

| Layer | Status |
|---|---|
| Panel (Next.js 16) | Pink UI, 3D tilt cards, glitch headings, shimmer loaders |
| Auth | Server-side session cookies (HMAC), superadmin from env only |
| Fleet | Exactly 100 LXC records (2GB×20, 4GB×20, 8GB×5, 12GB×10, 16GB×5, 24GB×10, 32GB×10, 64GB×5, 256GB×5, 512GB×5, 1TB×5) |
| Containers | Real user-namespace containers (`unshare` + chroot into hardlink-cloned Ubuntu 24.04.5 rootfs), real sshd per container, real veth/bridge networking |
| Terminal | xterm.js -> WebSocket -> real PTY (`script(1)` inside the container's namespaces). No sshx, no simulated shells |
| IPs / locations | Shown ONLY when a host agent registers real measured values. Unprovisioned = `—`. Never invented |
| Discord bot | Real template (discord.js + discord.py) in every container under pm2; outbound gateway test is a real curl |

## Quick start (panel)

```bash
npm install
cp .env.example .env.local   # set ADMIN_USERNAME/ADMIN_PASSWORD/SESSION_SECRET/AGENT_TOKEN
node scripts/generate-fleet.mjs
npm run build
node server.mjs              # panel + WS terminal bridge on :3000
```

## Bring real hardware (mission section 4)

On a Linux host you own:

```bash
export PANEL_URL=https://<your-panel>.vercel.app
export AGENT_TOKEN=<same token>
node agent/cherry-agent.mjs              # provisions all 100 + registers + heartbeats
node agent/cherry-agent.mjs --limit 5    # test run first
```

The agent measures the host's real geo location (ipinfo.io), real public IPv4/IPv6
(labeled `dedicated` or `shared-nat` honestly), provisions the containers and
registers everything. Until an agent connects, every record shows UNPROVISIONED —
that is the honesty contract, not a bug.

## Verification

```bash
node scripts/verify-battery.mjs cc-lxc-001 --json /tmp/battery-cc-lxc-001.json
```

Runs 100+ real commands inside the container (neofetch, free -m, df, nproc/lscpu,
public IP, discord gateway, apt update, toolchain versions, dd write test, sshd
checks...) and prints PASS/FAIL per check with actual output. The honest fleet table
is generated from these results only.
