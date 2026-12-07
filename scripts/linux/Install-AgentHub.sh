#!/usr/bin/env bash
set -Eeuo pipefail

usage() {
  printf '%s\n' 'Usage: sudo bash /opt/agent-hub/scripts/linux/Install-AgentHub.sh [--prepare-only] [--android-dedicated] [--android-cue]' \
    'Installs and starts ReDroid, Agent Hub and its Chromium session on Ubuntu 22.04/24.04 ARM64.' \
    'Place the source at /opt/agent-hub under your Ubuntu login user and install Node.js 24 first.' \
    '--prepare-only builds and installs the services without enabling or starting Agent Hub or Chromium.' \
    '--android-dedicated starts independent Android instances for Pickle and Vooy.' \
    '--android-cue also prepares Cue on Android; Windows Cue is not a Linux transport.'
}

fail() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

prepare_only=false
android_dedicated=false
android_cue=false
for option in "$@"; do
  case $option in
    --help|-h) usage; exit 0 ;;
    --prepare-only) prepare_only=true ;;
    --android-dedicated) android_dedicated=true ;;
    --android-cue) android_cue=true ;;
    *) usage >&2; exit 2 ;;
  esac
done
[[ $EUID == 0 ]] || fail 'Run this script with sudo.'
[[ $(uname -m) == aarch64 ]] || fail 'Use an Ubuntu ARM64 VM.'
# shellcheck source=/dev/null
source /etc/os-release
[[ $ID == ubuntu && ( $VERSION_ID == 22.04 || $VERSION_ID == 24.04 ) ]] \
  || fail 'Use Ubuntu 22.04 or 24.04 LTS.'
[[ $(realpath -- "$(dirname -- "$0")/../..") == /opt/agent-hub ]] \
  || fail 'Place the complete Agent Hub source at /opt/agent-hub first.'
[[ -x /usr/bin/node && -x /usr/bin/npm ]] && /usr/bin/node -e 'process.exit(Number(process.versions.node.split(".")[0]) === 24 ? 0 : 1)' \
  || fail 'Install Node.js 24 with /usr/bin/node and /usr/bin/npm before continuing.'

root=/opt/agent-hub
dashboard=$root/dashboard
owner=$(stat -c '%U' -- "$dashboard")
[[ $owner != root && $owner != UNKNOWN ]] || fail 'The dashboard source must be owned by your non-root Ubuntu login user.'
exec 9>/run/lock/agenthub-linux-install.lock
flock -n 9 || fail 'Another Agent Hub installation is running.'

if ! /usr/bin/node "$root/scripts/linux/Release-Build.mjs" check "$root" ||
      [[ ! -f $dashboard/node_modules/next/dist/bin/next ]]; then
  if systemctl is-active --quiet agent-hub.service; then
    fail 'Agent Hub is running without a reusable build. Stop it before rebuilding.'
  fi
  runuser -u "$owner" -- env PATH=/usr/bin:/bin bash "$root/scripts/linux/Build-AgentHub.sh"
fi

export DEBIAN_FRONTEND=noninteractive
redroid_install=$root/scripts/android/Install-OracleRedroid.sh
if $android_dedicated; then
  bash "$redroid_install" --device pickle
  bash "$redroid_install" --device vooy
else
  bash "$redroid_install"
fi
if $android_cue; then
  bash "$redroid_install" --device cue
fi
apt-get install -y --no-install-recommends snapd xvfb xauth x11vnc
if ! snap list chromium >/dev/null 2>&1; then
  snap install chromium
fi

getent passwd agenthub >/dev/null ||
  useradd --system --user-group --home-dir /var/lib/agent-hub --shell /usr/sbin/nologin agenthub
getent passwd agenthub-browser >/dev/null ||
  useradd --system --user-group --create-home --home-dir /home/agenthub-browser --shell /usr/sbin/nologin agenthub-browser

install -d -o root -g root -m 0700 /etc/agent-hub
install -d -o agenthub -g agenthub -m 0700 /var/lib/agent-hub
for unit in agent-hub.service agent-hub-browser.service; do
  install -m 0644 "$root/scripts/linux/$unit" "/etc/systemd/system/$unit"
done
systemctl daemon-reload
if $prepare_only; then
  printf '%s\n' 'Agent Hub services installed. The existing services were not started or enabled by this command.'
  exit 0
fi
systemctl enable --now agent-hub.service agent-hub-browser.service
/usr/bin/node "$root/scripts/linux/Wait-AgentHub.mjs"
systemctl is-active --quiet agent-hub-browser.service
printf '%s\n' 'Agent Hub is running. Open its loopback dashboard through SSH to link the six services.' \
  'Complete the Android and Chromium logins before allowing the Telegram worker to take over.'
