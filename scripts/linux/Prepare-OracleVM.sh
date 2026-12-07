#!/usr/bin/env bash
set -Eeuo pipefail
# This command prepares a destination. It never imports owner state or starts
# Telegram polling, and never changes OCI resources or Windows services.
[[ $EUID == 0 ]] || { printf '%s\n' 'Run with sudo on the destination VM.' >&2; exit 1; }
root=$(realpath -- "$(dirname -- "$0")/../..")
[[ $root == /opt/agent-hub ]] || { printf '%s\n' 'Extract the verified release to /opt/agent-hub.' >&2; exit 1; }
[[ $(uname -m) == aarch64 ]] || { printf '%s\n' 'Use Ubuntu ARM64 on the approved free A1 VM.' >&2; exit 1; }
bash "$root/scripts/linux/Bootstrap-AgentHub.sh"
/usr/bin/node "$root/scripts/linux/Verify-OracleRelease.mjs" "$root"
/usr/bin/node "$root/scripts/linux/Check-OracleVM.mjs" "$root"
bash "$root/scripts/linux/Install-AgentHub.sh" --prepare-only --android-dedicated --android-cue
printf '%s\n' 'Prepared. Owner state and service tokens have NOT been transferred.' \
  'Keep the PC as the sole sender until state transfer, VM-side logins and the six-provider acceptance test.'
