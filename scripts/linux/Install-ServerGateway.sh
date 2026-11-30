#!/usr/bin/env bash
set -Eeuo pipefail
fail(){ printf 'Error: %s\n' "$*" >&2; exit 1; }
[[ $# == 2 ]] || fail 'Usage: sudo bash Install-ServerGateway.sh PUBLIC_DNS_HOSTNAME AUTOSS_HTTPS_ORIGIN'
[[ $EUID == 0 ]] || fail 'Run with sudo on the destination server.'
root=$(realpath -- "$(dirname -- "$0")/../..")
[[ $root == /opt/agent-hub ]] || fail 'Install the source at /opt/agent-hub first.'
getent passwd agenthub >/dev/null || fail 'Prepare the Agent Hub service first.'
[[ -f /etc/systemd/system/agent-hub.service ]] || fail 'Prepare the Agent Hub service first.'
/usr/bin/node --input-type=module -e 'import {gatewayFiles} from "file:///opt/agent-hub/scripts/linux/Configure-ServerGateway.mjs"; gatewayFiles(process.argv[1],process.argv[2]);' "$1" "$2"
own_gateway=false
systemctl is-active --quiet autoss-gateway.service && own_gateway=true
if ! $own_gateway && [[ -n $(ss -H -ltn '( sport = :80 or sport = :443 )') ]]; then
  fail 'Ports 80 or 443 are already used. Review the existing web service first.'
fi
new_caddy=false
if ! command -v caddy >/dev/null; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update
  apt-get install -y --no-install-recommends caddy
  new_caddy=true
fi
if $new_caddy; then systemctl disable --now caddy.service; fi
/usr/bin/node "$root/scripts/linux/Configure-ServerGateway.mjs" "$1" "$2"
caddy validate --config /etc/caddy/autoss.Caddyfile --adapter caddyfile
install -m 0644 "$root/scripts/linux/autoss-gateway.service" /etc/systemd/system/autoss-gateway.service
systemctl daemon-reload
printf '%s\n' 'Server gateway is prepared but has not been started.' \
  'After importing state and completing service logins, enable agent-hub.service and autoss-gateway.service.' \
  'Permit TCP 80/443 for HTTPS. Keep the application, ADB, browser and VNC ports on loopback.'
