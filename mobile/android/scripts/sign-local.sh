#!/usr/bin/env bash
# Local-only Android release APK signing helper.
# Run ONLY on Panda's own machine. Never store keystores or passwords inside this repository.
# Usage:
#   KEYSTORE_PATH=/path/to/release.jks KEY_ALIAS=uksev \
#     mobile/android/scripts/sign-local.sh <unsigned-apk> <signed-apk>
set -euo pipefail

if [[ $# -lt 2 ]]; then
  echo "usage: KEYSTORE_PATH=/abs/path.jks KEY_ALIAS=alias $0 <unsigned.apk> <signed.apk>" >&2
  exit 2
fi

UNSIGNED_APK="$1"
SIGNED_APK="$2"
KEYSTORE_PATH="${KEYSTORE_PATH:?set KEYSTORE_PATH outside the git repo}"
KEY_ALIAS="${KEY_ALIAS:?set KEY_ALIAS}"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
ABS_KS="$(cd "$(dirname "$KEYSTORE_PATH")" && pwd)/$(basename "$KEYSTORE_PATH")"
case "$ABS_KS" in
  "$REPO_ROOT"/*)
    echo "REFUSING TO RUN: KEYSTORE_PATH must NEVER reside inside the git repository ($REPO_ROOT)." >&2
    exit 1
    ;;
esac

if ! command -v apksigner >/dev/null 2>&1; then
  echo "apksigner not found in PATH (install Android SDK build-tools)." >&2
  exit 1
fi

apksigner sign   --ks "$ABS_KS"   --ks-key-alias "$KEY_ALIAS"   --out "$SIGNED_APK"   "$UNSIGNED_APK"

apksigner verify --verbose "$SIGNED_APK"
echo "Signed & verified: $SIGNED_APK"
