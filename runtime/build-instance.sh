#!/bin/bash
# build-instance.sh — materialize a container rootfs from the shared template.
# usage: build-instance.sh <container-id>
# /usr, /var/lib, /var/cache are HARDLINKED into the template (near-zero
# incremental disk); /etc /root /home etc. are private copies.
set -eu

BASE="${CHERRY_BASE:-/home/z/my-project/cherry-infra}"
ID="${1:?usage: build-instance.sh <id>}"
SRC="$BASE/template/root"
INST="$BASE/instances/$ID"
DST="$INST/root"

[ -d "$SRC" ] || { echo "template missing: $SRC — run bootstrap.sh first" >&2; exit 1; }
[ -d "$DST" ] && { echo "instance already exists: $ID" >&2; exit 0; }

mkdir -p "$DST"
cd "$SRC"

hardlink_tree() {
  local src="$1" dst="$DST/$2"
  mkdir -p "$dst"
  (cd "$src" && find . -mindepth 1 \( -type d -o -type f -o -type l \) -print0) | \
  while IFS= read -r -d '' rel; do
    t="${rel#./}"
    if [ -d "$src/$t" ]; then
      mkdir -p "$dst/$t"
    elif [ -L "$src/$t" ]; then
      cp -P "$src/$t" "$dst/$t"
    elif [ -f "$src/$t" ]; then
      ln "$src/$t" "$dst/$t" 2>/dev/null || cp "$src/$t" "$dst/$t"
    fi
  done
}

copy_tree() {
  local src="$1" dst="$DST/$2"
  mkdir -p "$dst"
  (cd "$src" && find . -mindepth 1 \( -type d -o -type f -o -type l \) -print0) | \
  while IFS= read -r -d '' rel; do
    t="${rel#./}"
    if [ -d "$src/$t" ]; then
      mkdir -p "$dst/$t"
    else
      cp -a "$src/$t" "$dst/$t" 2>/dev/null || true
    fi
  done
}

hardlink_tree usr usr
hardlink_tree var/lib var/lib
hardlink_tree var/cache var/cache

for d in etc root home tmp run opt srv media mnt boot; do
  [ -d "$SRC/$d" ] && copy_tree "$d" "$d"
done

for d in bin sbin lib lib32 lib64 libx32; do
  if [ -L "$SRC/$d" ]; then
    cp -P "$SRC/$d" "$DST/$d"
  elif [ -d "$SRC/$d" ]; then
    hardlink_tree "$d" "$d"
  fi
done

mkdir -p "$DST/dev" "$DST/proc" "$DST/run" "$DST/tmp" "$DST/sys"
chmod 1777 "$DST/tmp" 2>/dev/null || true
mkdir -p "$DST/var/tmp" 2>/dev/null && chmod 1777 "$DST/var/tmp" 2>/dev/null || true

echo "instance built: $ID"
