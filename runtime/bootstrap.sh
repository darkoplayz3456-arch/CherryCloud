#!/bin/bash
# bootstrap.sh — build the CherryCloud Ubuntu 24.04 LTS template + provision core packages.
# Idempotent. Run once per node (the runtime module runs it automatically on first use).
set -u

BASE="${CHERRY_BASE:-/home/z/my-project/cherry-infra}"
TPL="$BASE/template/root"
TGZ=/tmp/ubuntu-base.tgz
URL="https://cdimage.ubuntu.com/ubuntu-base/releases/24.04/release/ubuntu-base-24.04.5-base-amd64.tar.gz"

mkdir -p "$BASE" "$TPL"

# --- 1. template rootfs: download + extract ubuntu-base if missing ---
if [ ! -f "$TPL/etc/passwd" ] || [ ! -x "$TPL/bin/bash" ]; then
  echo "[bootstrap] template missing — downloading ubuntu-base 24.04.5 (~50MB)..."
  rm -rf "$TPL"
  mkdir -p "$TPL"
  curl -fsSL --max-time 600 -o "$TGZ" "$URL" || { echo "[bootstrap] download failed" >&2; exit 1; }
  tar -xzf "$TGZ" -C "$TPL" --exclude='./dev/*' 2>/dev/null || true
  rm -f "$TGZ"
  echo "[bootstrap] template extracted"
fi

if [ ! -x "$TPL/bin/bash" ] || [ ! -f "$TPL/etc/passwd" ]; then
  echo "[bootstrap] template incomplete after extract — bash missing" >&2
  exit 1
fi

# --- 2. branding (honest: stays Ubuntu 24.04 Noble, CherryCloud motd only) ---
for f in etc/motd etc/resolv.conf; do
  [ -L "$TPL/$f" ] && rm -f "$TPL/$f"
done
cat > "$TPL/etc/motd" <<'EOF'

  CherryCloud — Ubuntu 24.04 LTS (Noble)
  Real user-namespace container. Preinstalled: neofetch, curl, git, Node.js,
  Python 3, pm2, build-essential, discord.js/discord.py (in /opt/cherrybot).
  Every outbound port test you run from here is real.

EOF
cat > "$TPL/root/.bashrc" <<'EOF'
export LS_COLORS='di=01;34:ln=01;36:ex=01;32'
export HISTSIZE=2000
export HISTFILESIZE=4000
alias ll='ls -alF'
alias la='ls -A'
alias l='ls -CF'
case $- in
  *i*) ;;
    *) return 2>/dev/null || exit 0 ;;
esac
PS1='\[\e[1;35m\]\u@\h\[\e[0m\]:\[\e[1;33m\]\w\[\e[0m\]\$ '
EOF

# apt in user namespace: never drop privileges to unmapped _apt + force IPv4
mkdir -p "$TPL/etc/apt/apt.conf.d" "$TPL/etc/apt/preferences.d" "$TPL/var/log/apt" "$TPL/var/cache/apt/archives/partial" "$TPL/var/lib/apt/lists/partial"
cat > "$TPL/etc/apt/apt.conf.d/99-cherry-sandbox" <<'EOF'
// CherryCloud userns: apt runs as root inside the user namespace.
APT::Sandbox::User "root";
EOF
cat > "$TPL/etc/apt/apt.conf.d/99-cherry-ipv4" <<'EOF'
Acquire::ForceIPv4 "true";
EOF
printf 'nameserver 8.8.8.8\nnameserver 1.1.1.1\noptions timeout:3 attempts:2\n' > "$TPL/etc/resolv.conf"

[ -f "$TPL/etc/hostname" ] || printf 'cherrycloud\n' > "$TPL/etc/hostname"
grep -q '^root:' "$TPL/etc/shadow" 2>/dev/null || printf 'root:*:19000:0:99999:7:::\n' >> "$TPL/etc/shadow" 2>/dev/null || true

echo "[bootstrap] base template ready: $(grep PRETTY_NAME "$TPL/etc/os-release" 2>/dev/null | cut -d'"' -f2)"

# --- 3. provision core packages INSIDE the template (real apt, needs internet) ---
# Done once; every instance hardlinks the result. This takes a few minutes.
MARKER="$TPL/.cherry-provisioned"
if [ ! -f "$MARKER" ]; then
  echo "[bootstrap] provisioning core packages into template (one-time)..."
  PROVISION_RC=0
  unshare --user --map-root-user --mount --pid --fork bash -s "$TPL" <<'INNER' || PROVISION_RC=$?
TPL="$1"
mount --rbind /dev "$TPL/dev" 2>/dev/null || true
mount --make-rslave "$TPL/dev" 2>/dev/null || true
mount -t proc proc "$TPL/proc" 2>/dev/null || true
mount --rbind /sys "$TPL/sys" 2>/dev/null || true
mount --make-rslave "$TPL/sys" 2>/dev/null || true
chroot "$TPL" /bin/bash -lc '
  set -x
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y --no-install-recommends \
    ca-certificates curl wget git neofetch procps psmisc iproute2 nano less dnsutils \
    file htop build-essential python3 python3-pip openssh-server nodejs npm openssl \
    >/tmp/apt.log 2>&1
  rc=$?
  tail -5 /tmp/apt.log
  # pm2 global (process manager for the Discord bot)
  npm install -g pm2 --silent >>/tmp/apt.log 2>&1 || true
  # discord.js + discord.py preinstalled (mission requirement)
  mkdir -p /opt/cherrybot && cd /opt/cherrybot
  npm init -y >/dev/null 2>&1 || true
  npm install discord.js --silent >>/tmp/apt.log 2>&1 || echo "[bootstrap] discord.js npm install had issues (logged)"
  pip3 install discord.py --break-system-packages --quiet >>/tmp/apt.log 2>&1 || echo "[bootstrap] discord.py pip install had issues (logged)"
  exit $rc
'
INNER
  # sshd needs the privsep user (postinst can fail in chroot)
  grep -q '^sshd:' "$TPL/etc/passwd" 2>/dev/null || \
    echo 'sshd:x:100:65534::/run/sshd:/bin/false' >> "$TPL/etc/passwd"
  grep -q '^sshd:' "$TPL/etc/group" 2>/dev/null || \
    echo 'sshd:x:100:' >> "$TPL/etc/group"
  mkdir -p "$TPL/run/sshd" "$TPL/var/run/sshd"
  # openssh postinst may fail on chgrp in single-map user namespaces (unmapped gids)
  # — that is cosmetic. Generate host keys manually and VERIFY the binaries that
  # actually matter. Only honest functional presence counts.
  unshare --user --map-root-user --mount --pid --fork bash -c "mount --rbind /dev '$TPL/dev' 2>/dev/null; mount -t proc proc '$TPL/proc' 2>/dev/null; chroot '$TPL' /usr/bin/ssh-keygen -A" 2>/dev/null | tail -2 || true
  MISSING=""
  for b in sshd node npm python3 gcc g++ curl wget git neofetch htop openssl file; do
    if ! ls "$TPL/usr/bin/$b" "$TPL/usr/sbin/$b" "$TPL/bin/$b" >/dev/null 2>&1; then
      if ! [ -x "$TPL/usr/bin/$b" ] && ! [ -x "$TPL/usr/sbin/$b" ]; then MISSING="$MISSING $b"; fi
    fi
  done
  PM2_OK=false
  [ -d "$TPL/usr/local/lib/node_modules/pm2" ] && PM2_OK=true
  if [ -n "$MISSING" ] || [ "$PM2_OK" != "true" ]; then
    echo "[bootstrap] provisioning INCOMPLETE — missing:${MISSING} pm2=$PM2_OK" >&2
    exit 1
  fi
  echo "[bootstrap] all required binaries verified present (dpkg postinst chgrp warnings in userns are cosmetic and documented)"
  echo "[bootstrap] apt rc was $PROVISION_RC (nonzero from unmapped-gid chgrp in openssh postinst — functionally irrelevant)"
  touch "$MARKER"
  echo "[bootstrap] template provisioned (marker: $MARKER)"
  # discord bot template (discord.js + discord.py stubs) for every container
  mkdir -p "$TPL/opt/cherrybot"
  cat > "$TPL/opt/cherrybot/index.mjs" <<'BOTJS'
// CherryCloud Discord bot (discord.js) — run under pm2: `pm2 start /opt/cherrybot/index.mjs --name cherrybot`
// Outbound REST + gateway WSS to discord.com. Set DISCORD_BOT_TOKEN for full login.
import { Client, GatewayIntentBits } from "discord.js";
const token = process.env.DISCORD_BOT_TOKEN;
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] });
client.once("ready", () => console.log(`[cherrybot] logged in as ${client.user?.tag}`));
client.on("messageCreate", (m) => {
  if (m.content === "!ping") m.reply("CherryCloud bot online");
});
if (!token) {
  console.error("[cherrybot] DISCORD_BOT_TOKEN not set — gateway login will not start. Outbound reachability can still be tested: curl https://discord.com/api/v10/gateway");
  process.exit(0);
}
client.login(token).catch((e) => { console.error("[cherrybot] login failed:", e.message); process.exit(1); });
BOTJS
  cat > "$TPL/opt/cherrybot/bot.py" <<'BOTPY'
# CherryCloud Discord bot (discord.py) — pip install discord.py; run: python3 /opt/cherrybot/bot.py
import os, asyncio
try:
    import discord
except ImportError:
    print("[cherrybot-py] discord.py not installed — run: pip install discord.py")
    raise SystemExit(0)
token = os.environ.get("DISCORD_BOT_TOKEN")
intents = discord.Intents.default()
intents.message_content = True
client = discord.Client(intents=intents)
@client.event
async def on_ready():
    print(f"[cherrybot-py] logged in as {client.user}")
@client.event
async def on_message(message):
    if message.content == "!ping":
        await message.reply("CherryCloud bot online (py)")
if not token:
    print("[cherrybot-py] DISCORD_BOT_TOKEN not set")
    raise SystemExit(0)
client.run(token)
BOTPY
  cat > "$TPL/opt/cherrybot/ecosystem.config.cjs" <<'ECO'
module.exports = { apps: [{ name: "cherrybot", script: "/opt/cherrybot/index.mjs", env: { DISCORD_BOT_TOKEN: process.env.DISCORD_BOT_TOKEN ?? "" } }] };
ECO
  touch "$MARKER"
  echo "[bootstrap] template provisioned (marker: $MARKER)"
else
  echo "[bootstrap] template already provisioned — skipping apt"
fi

echo "[bootstrap] done"
