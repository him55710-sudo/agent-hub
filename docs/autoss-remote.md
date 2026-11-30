# autoss remote PC connection

The production site authenticates the allowed Google owner. Application API requests are relayed through a Microsoft Dev Tunnel to an HMAC-authenticated gateway on `127.0.0.1:39218`. The ordinary desktop server stays on `127.0.0.1:39217`.

The gateway starts with Agent Hub. It reads `%LOCALAPPDATA%/Agent Hub/data/remote-gateway.json` containing `key`, `tunnelId`, and the production `origin`. Never copy this file into source or deployment bundles. Production encrypted environment variables are `AUTOSS_GATEWAY_URL`, `AUTOSS_GATEWAY_KEY`, and `AUTOSS_GATEWAY_OWNER`. The local key and production key must match.

The signed request includes the exact payload, timestamp, and single-use nonce. Requests expire after 60 seconds. State-changing requests retain a durable execution receipt under `data/remote-requests`. Ordinary reads do not write receipts. The gateway permits application API paths and excludes authentication, hosted administration, and remote-link endpoints.

The CLI is the official signed `runtime/devtunnel.exe`. Its host process runs hidden and restarts after exit. The tunnel URL is fixed by the persistent tunnel configuration. The PC must be awake, connected to the internet, and running Agent Hub. Dev Tunnels is a preview service; this connection is not an independent always-on cloud worker.

## November 28 storage incident

The former Blob mailbox repeatedly stored and polled RPC requests and responses. This exhausted the Blob operation quota, suspending reads with HTTP 403. The previous authentication handling misleadingly described the failure as an expired PC connection. The Blob data was retained. With the direct gateway configured, normal RPC and periodic summary publication no longer use Blob. The legacy hosted device and push endpoints return 410 in direct mode.

## Project organization

Project assignment uses an explicit folder selection, an existing linked run/thread, or an unambiguous name in the request. Manual assignments take precedence. Ambiguous conversations remain in the unassigned list and can be assigned inside the app. New global conversations default to automatic classification; requests created within a project stay in that project.

Completed legacy hub runs can be reclassified conservatively. Their original project is retained so later classifier corrections can be applied without rewriting conversation content. Active runs, manual selections, councils, and contests are excluded from legacy reassignment. Project records and run-linked final files inherit the resulting project.

## Verification

Verify that unauthenticated public API requests and unsigned tunnel requests return 401. Check `/api/remote-link` locally and the public connection panel after Google login. Confirm project records and source counts through `/api/projects`; use project-filtered `/api/agent-activity` for original agent records. During release installation, in-flight mutations block switching, while ordinary reads can retry after the restart.
