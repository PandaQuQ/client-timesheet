#!/usr/bin/env bash
# Build the Ubuntu Touch .click package for the MKPM 账本 web app.
# The package is unsigned. Output: <out-dir>/uksev-timesheet-<version>.click and its .sha256.
set -euo pipefail

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${1:-$SRC_DIR/../../dist-mobile}"
VERSION="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' "$SRC_DIR/manifest.json")"
NAME="uksev-timesheet-${VERSION}.click"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/data" "$WORK/control" "$OUT_DIR"

for f in manifest.json uksev-timesheet.desktop uksev-timesheet.apparmor icon.png setup.html; do
  cp "$SRC_DIR/$f" "$WORK/data/$f"
done
chmod 644 "$WORK"/data/*

cp "$SRC_DIR/manifest.json" "$WORK/control/manifest"
(
  cd "$WORK/data"
  find . -type f -printf '%P\n' | LC_ALL=C sort | xargs md5sum > "$WORK/control/md5sums"
)
printf 'Installed-Size: %s\n' "$(du -sk "$WORK/data" | cut -f1)" > "$WORK/control/preinst" 2>/dev/null || true
rm -f "$WORK/control/preinst"

TAR_OPTS=(--owner=0 --group=0 --numeric-owner --sort=name --mtime='UTC 2020-01-01')
tar "${TAR_OPTS[@]}" -czf "$WORK/control.tar.gz" -C "$WORK/control" .
tar "${TAR_OPTS[@]}" -czf "$WORK/data.tar.gz" -C "$WORK/data" .

printf '2.0\n' > "$WORK/debian-binary"
printf '0.4\n' > "$WORK/_click-binary"

OUT_DIR="$(cd "$OUT_DIR" && pwd)"
rm -f "$OUT_DIR/$NAME"
(cd "$WORK" && ar rcD "$OUT_DIR/$NAME" debian-binary _click-binary control.tar.gz data.tar.gz)
(cd "$OUT_DIR" && sha256sum "$NAME" > "$NAME.sha256")
cat "$OUT_DIR/$NAME.sha256"
