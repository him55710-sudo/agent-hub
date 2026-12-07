#!/usr/bin/env bash
set -Eeuo pipefail

if [[ ${1-} == --help && $# == 1 ]]; then
  printf '%s\n' 'Build Agent Hub as a non-root user on Ubuntu 22.04/24.04 ARM64 with Node.js 24.' \
    'Run: bash scripts/linux/Build-AgentHub.sh' \
    'Builds the dashboard in this source tree. Services and databases are managed separately.'
  exit 0
fi

fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }
[[ $# == 0 && $EUID != 0 ]] || fail 'Run the build as the non-root owner of the source directory.'
[[ $(uname -m) == aarch64 ]] || fail 'This build targets the OCI Ampere A1 ARM64 VM.'
# shellcheck source=/dev/null
source /etc/os-release
[[ $ID == ubuntu && ( $VERSION_ID == 22.04 || $VERSION_ID == 24.04 ) ]] || fail 'Use Ubuntu 22.04 or 24.04.'
[[ -x /usr/bin/node && -x /usr/bin/npm ]] && /usr/bin/node -e 'process.exit(process.versions.node === "24.22.3" ? 0 : 1)' \
  || fail 'Install Node.js 24.22.3 first with Bootstrap-AgentHub.sh.'

root=$(realpath -- "$(dirname -- "$0")/../..")
if [[ $root == /opt/agent-hub ]] && systemctl is-active --quiet agent-hub.service; then
  fail 'Build in a staging directory while Agent Hub is running.'
fi

cd "$root/dashboard"
exec 8> .agent-hub-build.lock
flock -n 8 || fail 'Another dashboard build is running in this directory.'
rm -f -- .next/agenthub-linux-arm64
export NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_AUTOSS_PORTABLE=1 AGENT_HUB_OFFLINE_PREVIEW=1
source_hash=$(/usr/bin/node "$root/scripts/linux/Release-Build.mjs" fingerprint "$root")
/usr/bin/npm ci --ignore-scripts --no-audit --no-fund
/usr/bin/npm run build
[[ -s .next/BUILD_ID ]] || fail 'The production build did not produce a build ID.'
/usr/bin/node "$root/scripts/linux/Release-Build.mjs" stamp "$root" "$source_hash"
printf '%s\n' 'Ubuntu ARM64 dashboard production build is ready.'
