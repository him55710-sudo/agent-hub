#!/usr/bin/env bash
set -Eeuo pipefail
fail(){ printf 'Error: %s\n' "$*" >&2; exit 1; }
[[ $EUID == 0 ]] || fail 'Run with sudo on the destination server.'
[[ $(uname -m) == aarch64 ]] || fail 'Use the Always Free Ampere ARM64 VM.'
# shellcheck source=/dev/null
source /etc/os-release
[[ $ID == ubuntu && ( $VERSION_ID == 22.04 || $VERSION_ID == 24.04 ) ]] || fail 'Use Ubuntu 22.04 or 24.04.'
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends ca-certificates curl xz-utils
if [[ ! -x /usr/bin/node ]]; then
  [[ ! -e /usr/bin/node && ! -L /usr/bin/node && ! -e /usr/bin/npm && ! -L /usr/bin/npm && ! -e /usr/bin/npx && ! -L /usr/bin/npx ]] || fail 'Review the existing Node installation.'
  temp=$(mktemp -d)
  trap 'rm -rf -- "$temp"' EXIT
  archive=node-v24.22.3-linux-arm64.tar.xz
  curl --fail --silent --show-error --location --proto '=https' --tlsv1.2 \
    "https://nodejs.org/dist/v24.22.3/$archive" -o "$temp/$archive"
  printf '%s  %s\n' '6e51a2ada00f0011cc266f65d98922b403d7ad88f809ca2aa615a5fe1ce6e86c' "$temp/$archive" | sha256sum --check -
  [[ ! -e /opt/node-v24.22.3-linux-arm64 ]] || fail 'Review the existing Node runtime directory.'
  tar -xJf "$temp/$archive" -C /opt
  ln -s /opt/node-v24.22.3-linux-arm64/bin/node /usr/bin/node
  ln -s /opt/node-v24.22.3-linux-arm64/bin/npm /usr/bin/npm
  ln -s /opt/node-v24.22.3-linux-arm64/bin/npx /usr/bin/npx
fi
/usr/bin/node -e 'process.exit(process.versions.node==="24.22.3"?0:1)' || fail 'Use Node.js 24.22.3; review the existing runtime before replacing it.'
if ! command -v codex >/dev/null; then
  PATH=/usr/bin:/bin /usr/bin/npm install --global --prefix /usr/local --no-audit --no-fund @openai/codex@0.172.0
fi
printf '%s\n' 'Runtime dependencies prepared. No project worker has been started.' \
  'Install-AgentHub.sh --prepare-only prepares Android and the persistent browser.' \
  'Complete Codex and app authentication on this server before the final handover.'
