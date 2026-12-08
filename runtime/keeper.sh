#!/bin/bash
# keeper.sh — CherryCloud VPS init (spawned by fleet-holder as:
#   unshare --net --mount --uts --pid --fork bash keeper.sh
# with env: CHERRY_ROOT CHERRY_ID CHERRY_IPV4 CHERRY_IPV6 CHERRY_RAMMB CHERRY_CPU
#           CHERRY_HOSTNAME CHERRY_SSH_PORT CHERRY_BRIDGE_PID)
#
# Ported from the proven Zencloud keeper with CherryCloud honesty fixes:
#   * real /proc (no fake plan meminfo/cpuinfo/uptime/loadavg files)
#   * root password from a 0600 file written by the holder
#   * CherryCloud paths
set -u

ROOT="${CHERRY_ROOT:?CHERRY_ROOT required}"
ID="${CHERRY_ID:?CHERRY_ID required}"
IPV4="${CHERRY_IPV4:?CHERRY_IPV4 required}"
IPV6="${CHERRY_IPV6:?CHERRY_IPV6 required}"
RAMMB="${CHERRY_RAMMB:-4096}"
CPU="${CHERRY_CPU:-1}"
HN="${CHERRY_HOSTNAME:-$ID}"
SSH_PORT="${CHERRY_SSH_PORT:-22022}"
BRIDGE_PID="${CHERRY_BRIDGE_PID:?CHERRY_BRIDGE_PID required}"

BASE="${CHERRY_BASE:-/home/z/my-project/cherry-infra}"
INSTANCES="$BASE/instances"
SHARE="$INSTANCES/$ID/share"
LOG=/tmp/keeper-$ID.log
READY=/tmp/cherrycloud-vps-$ID.ready
PW_FILE="$INSTANCES/$ID/.sshpw"

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*" >> "$LOG" 2>/dev/null || true; }
log "keeper start id=$ID port=$SSH_PORT ram=$RAMMB cpu=$CPU"

# --- 1. identity --------------------------------------------------------------
mkdir -p "$ROOT/dev" "$ROOT/proc" "$ROOT/sys" "$ROOT/tmp" "$ROOT/etc" \
  "$ROOT/run/sshd" "$ROOT/var/run/sshd" "$ROOT/var/log" "$ROOT/.share" "$SHARE"
chmod 755 "$ROOT/run/sshd" "$ROOT/var/run/sshd" 2>/dev/null || true
chown 0:0 "$ROOT/run/sshd" "$ROOT/var/run/sshd" 2>/dev/null || true

printf '%s\n' "$HN" > "$ROOT/etc/hostname"
cat > "$ROOT/etc/hosts" <<HOSTS
127.0.0.1 localhost
127.0.1.1 $HN
$IPV4 $HN
$IPV6 $HN
::1 localhost ip6-localhost ip6-loopback
ff02::1 ip6-allnodes
ff02::2 ip6-allrouters
HOSTS

# --- 2. network (real netns) ----------------------------------------------------
ip link set lo up 2>/dev/null || true
# plan IP on dummy; if the kernel lacks the dummy module, fall back to lo
ip link add eth0 type dummy 2>/dev/null || true
if ! ip link show eth0 >/dev/null 2>&1; then
  ip addr add "$IPV4/32" dev lo 2>/dev/null || true
  ip addr add "$IPV6/128" dev lo nodad 2>/dev/null || true
fi
ip addr add "$IPV4/32" dev eth0 2>/dev/null || true
ip addr add "$IPV6/128" dev eth0 nodad 2>/dev/null || true
ip link set eth0 up 2>/dev/null || true

PEER="peer-k$$_$RANDOM"
if ip link add vethc type veth peer name "$PEER" 2>/dev/null; then
  ip link set "$PEER" netns "$BRIDGE_PID" 2>/dev/null || true
  n=0
  while [ $n -lt 10 ]; do
    if nsenter -t "$BRIDGE_PID" -n ip link set "$PEER" master br0 2>/dev/null && \
       nsenter -t "$BRIDGE_PID" -n ip link set "$PEER" up 2>/dev/null; then
      break
    fi
    sleep 0.2
    n=$((n + 1))
  done
  log "veth peer=$PEER enslaved=$([ $n -lt 10 ] && echo yes || echo no)"
else
  log "veth create failed (no bridge networking)"
fi
ip link set vethc up 2>/dev/null || true

V4="10.78.$((2 + RANDOM % 253)).$((2 + RANDOM % 253))"
V6="fd5c:71a3:ffff::$(printf '%x' $((RANDOM % 65535)))"
ip addr add "$V4/24" dev vethc 2>/dev/null || true
ip addr add "$V6/128" dev vethc nodad 2>/dev/null || true
sysctl -w net.ipv6.conf.all.accept_dad=0 >/dev/null 2>&1 || true
ip route add 10.77.0.0/16 dev vethc scope link 2>/dev/null || true
ip route add default dev vethc scope link 2>/dev/null || true
ip -6 route add fd5c:71a3::/48 dev vethc scope link 2>/dev/null || true
ip -6 route add default dev vethc scope link 2>/dev/null || true

# --- 3. mounts (REAL /proc — honesty requirement: no fabricated plan files) -----
mount --rbind /dev "$ROOT/dev" 2>/dev/null || true
mount --make-rslave "$ROOT/dev" 2>/dev/null || true
mount -t proc proc "$ROOT/proc" 2>/dev/null || mount --rbind /proc "$ROOT/proc" 2>/dev/null || true
mount --bind "$SHARE" "$ROOT/.share" 2>/dev/null || true

# --- 4. sshd + root password -----------------------------------------------------
# privsep user mapped to 0:0 — unmapped gids (100/65534) make setgroups() fail in
# single-map user namespaces. The container is already namespace-isolated; privsep
# provides no additional security here, so this is a documented container-ism.
grep -q '^sshd:' "$ROOT/etc/passwd" 2>/dev/null && \
  sed -i 's/^sshd:x:[0-9]*:[0-9]*:/sshd:x:0:0:/' "$ROOT/etc/passwd" 2>/dev/null
grep -q '^sshd:' "$ROOT/etc/passwd" 2>/dev/null || \
  echo 'sshd:x:0:0::/run/sshd:/bin/false' >> "$ROOT/etc/passwd" 2>/dev/null || true

if [ -f "$PW_FILE" ]; then
  PW=$(tr -d '\n' < "$PW_FILE" 2>/dev/null || true)
  PW="${PW//\'/}"
  if [ -n "$PW" ]; then
    HASH=$(chroot "$ROOT" /bin/bash -c "openssl passwd -6 '$PW' 2>/dev/null" || true)
    if [ -n "$HASH" ]; then
      sed -i "s|^root:[^:]*:|root:$HASH:|" "$ROOT/etc/shadow" 2>/dev/null || true
    fi
  fi
  rm -f "$PW_FILE"
fi

cat > "$ROOT/etc/ssh/sshd_config.d/cherrycloud.conf" 2>/dev/null <<SSHD
Port $SSH_PORT
PermitRootLogin yes
PasswordAuthentication yes
KbdInteractiveAuthentication no
UsePAM no
PrintMotd yes
Subsystem sftp internal-sftp
ClientAliveInterval 60
ClientAliveCountMax 5
SSHD
if [ ! -f "$ROOT/etc/ssh/sshd_config" ]; then
cat > "$ROOT/etc/ssh/sshd_config" <<SSHD2
Port $SSH_PORT
PermitRootLogin yes
PasswordAuthentication yes
KbdInteractiveAuthentication no
UsePAM no
PrintMotd yes
Subsystem sftp internal-sftp
ClientAliveInterval 60
ClientAliveCountMax 5
SSHD2
fi
chmod 600 "$ROOT/etc/ssh/sshd_config.d/cherrycloud.conf" 2>/dev/null || true

# --- 5. plan caps (ulimit = per-process address-space cap; honest enforcement) ---
ulimit -v $((RAMMB * 1024)) 2>/dev/null || true
ulimit -u $((CPU * 512)) 2>/dev/null || true
if [ "$CPU" -ge 1 ] 2>/dev/null; then
  taskset -c "$(seq -s, 0 $((CPU - 1)))" $$ >/dev/null 2>&1 || true
fi
hostname "$HN" 2>/dev/null || true

# --- 6. readiness + pidns init loop ----------------------------------------------
echo ready > "$READY" 2>/dev/null || true
log "ready (ssh port $SSH_PORT)"

# In-container SSH server: dropbear preferred (OpenSSH's preauth seccomp filter
# blocks setgroups() in single-map user namespaces; dropbear speaks SSH-2.0 and is
# Termius-compatible). sshd is used when dropbear is absent.
if [ -x "$ROOT/usr/sbin/dropbear" ]; then
  log "starting dropbear on port $SSH_PORT (-R auto hostkeys)"
  while true; do
    chroot "$ROOT" /usr/sbin/dropbear -F -E -R -p "$SSH_PORT" >> /tmp/sshd-$ID.log 2>&1 &
    wait $!
    log "dropbear exited ($?) — restarting in 2s"
    sleep 2
  done
fi

if [ ! -x "$ROOT/usr/sbin/sshd" ]; then
  log "no sshd binary — headless keeper (sleep infinity)"
  exec sleep infinity
fi

while true; do
  chroot "$ROOT" /usr/sbin/sshd -D -e >> /tmp/sshd-$ID.log 2>&1 &
  wait $!
  log "sshd exited ($?) — restarting in 2s"
  sleep 2
done
