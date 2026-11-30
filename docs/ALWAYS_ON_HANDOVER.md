# autoss always-on handover

The current production frontend authenticates the owner with Google and relays signed application API requests to an execution host. A running website alone does not execute Android or browser agents. The execution host must own the persistent project files, browser profile, Android instances and service credentials.

## Oracle deployment

Use an Always Free eligible Ampere A1 instance in the account's home region, within 2 OCPUs and 12 GB total. The existing scripts target Ubuntu 22.04/24.04 ARM64. Verify existing resources and block storage before creation. Availability must be verified by a successful allocation; an eligible shape does not imply available capacity.

Prepare the source at `/opt/agent-hub`, owned by the Ubuntu login user. Run `sudo bash scripts/linux/Bootstrap-AgentHub.sh`, then `sudo bash scripts/linux/Install-AgentHub.sh --prepare-only`. The bootstrap pins Node.js 24.22.3 with the official ARM64 checksum and installs Codex CLI 0.172.0 from its official npm package. It does not copy the PC's Codex login.

Run `sudo bash scripts/linux/Install-ServerGateway.sh PUBLIC_HOSTNAME https://autoss-kirio.vercel.app`. The public hostname must resolve to the VM. The gateway is prepared without starting the worker. Caddy provides managed HTTPS; only POST `/health` and `/rpc` reach the application gateway. All gateway requests require valid HMAC signatures. Keep dashboard, ADB, browser extension and VNC ports on loopback. Allow HTTPS TCP 443 and ACME TCP 80, and restrict SSH access to the administrator's source address where possible.

The gateway credential stays in `/etc/agent-hub/gateway-key`, root-readable only. systemd passes it to the unprivileged worker through `LoadCredential`. It is never printed by the configuration command. Production must receive the same key as an encrypted environment variable through a secure administrator channel. Set `AUTOSS_GATEWAY_URL`, `AUTOSS_GATEWAY_HOST` to the exact DNS name, `AUTOSS_GATEWAY_RUNTIME=server`, and the existing owner. Do not change production until the new host is actually ready. A PC health reply cannot satisfy a server-mode readiness check.

## State and service sessions

Prepare server-side logins before final cutover. Poke and the Telegram owner bot use their existing narrowly scoped service tokens, supplied as systemd credentials. Android apps, WhatsApp, personal Dot and any Codex connector sessions require authentication on the server. Confirm each real provider and its incoming replies; a local simulated agent with the same name is not a replacement for a provider.

Follow `ORACLE_REDROID.md` for the private Android and browser services. Keep the old worker as the sole active sender until the destination has been inspected. Pause new work, wait for sends to settle, stop the Windows worker and its watchdog, then export state with `Move-HubState.mjs`. Version 2 also preserves project folders, lifecycle settings and `final-work` binary artifacts. Transfer the verified bundle through SSH and import into a new destination directory. Host-specific bindings and gateway credentials are excluded. Transfer valid Notion OAuth credentials separately through SSH if continuing that connection; do not place credentials in an archive or a deployment bundle.

Enable `agent-hub.service`, `agent-hub-browser.service` and `autoss-gateway.service` after state import and session authentication. For the same Telegram bot, never leave both hosts polling. Restore uncertain sends by matching provider receipts before considering a retry.

## Acceptance

Verify Google owner access, unsigned gateway rejection, repeated project reads, a real agent request and matching reply, an approval request and its recorded decision, artifact download, and server reboot recovery. Stop the PC worker and tunnel during the final remote test. Mark the handover complete only when these paths work through the new server and the real providers.

## Fallbacks

For the current provider comparison and account checks, see `FREE_CLOUD_OPTIONS.md`. Oracle Always Free compute must remain in the tenancy's home region; subscribing to another region does not transfer this allowance. Cloudflare Workers can serve API integrations but is not an Android VM. AWS and Google Cloud trial credits must not be described as perpetual free hosting.

Allocation evidence, 2026-11-28: the Tokyo home-region AD-1 rejected both 2 OCPU / 12 GB and 1 OCPU / 6 GB A1 requests with `Out of capacity`. No successful VM allocation or IP was obtained. The existing PC gateway remains the production execution host. Do not label the migration complete or change production to server mode on this evidence. See `SPARE_HOST_HANDOVER.md` for the prepared Windows fallback.

If A1 capacity is unavailable, try a smaller eligible allocation in the same home region or another availability domain if the region has one. Do not silently upgrade the account or create a paid shape. An E2 Micro can host a small API/controller, but 1 GB RAM is not a replacement for a multi-app Android and browser execution host.

A spare Windows desktop can instead run the existing BlueStacks and browser stack. Transfer data with the same single-sender discipline, install the portable app and reauthenticate its services. The spare host, internet and power must stay on; the everyday laptop may be off. Configure unattended startup and power policy on that host with the user's approval. Keep a second device as a cold standby. Automatic dual active senders can duplicate messages and approvals.

If every home device must be off and no free cloud allocation is available, independent full execution needs another suitable cloud host. Without one, only provider APIs can run remotely; app-only automation remains unavailable. Choose a paid host only with an explicit spending limit and the required purchase approval.
