# autoss always-on handover

The current production frontend authenticates the owner with Google and relays signed application API requests to an execution host. A running website alone does not execute Android or browser agents. The execution host must own the persistent project files, browser profile, Android instances and service credentials.

## Oracle deployment

### 미국 홈 리전 배포 준비

미국 홈 리전용 [OCI Terraform 설정](../scripts/cloud/oci-vm/main.tf)으로 Ubuntu 24.04 ARM64 VM 한 대와 전용 네트워크를 구성합니다. 기본값은 Ampere A1 2 OCPU, 12 GB RAM, 50 GB 부팅 디스크입니다. A1 용량이 부족하면 같은 홈 리전의 다른 가용성 도메인을 확인할 수 있습니다. `ocpus = 1`이면 8 GB로 계획합니다. 소형 할당에서 두 Android 기기와 브라우저를 함께 운영할 수 있는지는 부하와 메모리를 확인합니다. [Oracle Always Free 한도 및 용량](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)

Oracle Free Tier는 1인당 계정 하나를 허용합니다. 승인된 계정의 **실제 홈 리전**을 확인하고, OCI 콘솔에서 해당 테넌시의 기존 A1 할당과 부팅·블록 볼륨 사용량을 함께 확인합니다. 계획은 홈 리전, 해당 리전의 가용성 도메인, 호환 Ubuntu 이미지와 관리자 IP를 검증합니다. 확인된 무료 자원 총량에는 기존 리소스도 포함됩니다. [Oracle Free Tier 가입 조건](https://www.oracle.com/cloud/free/faq/)

1. 새 테넌시에 접근할 수 있게 되면 OCI CLI의 `oci session authenticate --region <미국-홈-리전> --profile-name KIRIO_US`로 브라우저 인증을 완료합니다. Terraform은 OCI 설정 파일의 `KIRIO_US` 프로필을 사용합니다. [OCI 토큰 인증](https://docs.oracle.com/en-us/iaas/Content/dev/terraform/configuring.htm#security-token-authentication)
2. `scripts/cloud/oci-vm`에서 `kirio.tfvars.example`을 `kirio.tfvars`로 복사합니다. 실제 홈 리전, 테넌시와 컴파트먼트 OCID, 선택한 가용성 도메인 이름, 관리자 IPv4 `/32`, SSH 공개키를 채웁니다. 루트 컴파트먼트를 사용하면 컴파트먼트 OCID는 테넌시 OCID와 같습니다.
3. Terraform 1.13 이상에서 `terraform init`과 `terraform plan -var-file=kirio.tfvars -out=kirio.tfplan`을 실행합니다. 초기 수신 규칙은 관리자 IPv4의 TCP 22 하나입니다. 계획 검토와 실제 할당을 진행할 때 `terraform apply kirio.tfplan`을 실행하면 `terraform output -raw ssh_target`에서 SSH 대상을 확인할 수 있습니다. 상태 파일은 같은 배포를 갱신할 때 재사용합니다.
4. 배포할 소스를 VM의 `/opt/agent-hub`에 로그인 사용자 소유로 준비합니다. 소스 묶음을 사용할 경우 `scp`로 VM에 복사하고 `PACKAGE.tar.gz`를 해당 파일명으로 바꿉니다. 아래 명령은 런타임을 설치하고 Pickle과 Vooy에 별도 Android 저장소와 ADB 포트를 배정합니다. 서비스 인증은 VM에서 진행합니다.

```sh
sudo install -d -o "$(id -un)" -g "$(id -gn)" /opt/agent-hub
tar -xzf ~/PACKAGE.tar.gz -C /opt/agent-hub
sudo bash /opt/agent-hub/scripts/linux/Bootstrap-AgentHub.sh
sudo bash /opt/agent-hub/scripts/linux/Install-AgentHub.sh --prepare-only --android-dedicated
```

[전용 Android 기기 연결](ORACLE_REDROID.md#pickle과-vooy-전용-기기)과 아래의 상태 이전·검증 순서로 진행합니다. 공개 프런트엔드에서 VM 작업을 호출하는 단계에서만 게이트웨이 DNS·TLS를 설정하고 별도 OCI 수신 규칙으로 TCP 80/443을 추가합니다. Ubuntu의 Hub·ADB·VNC는 각자의 루프백에서 동작합니다.

### VM 런타임과 게이트웨이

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

Phoenix allocation evidence, 2026-12-01 KST: the Oracle Console and authenticated Cloud Shell confirmed `us-phoenix-1` as the home region. All three availability domains rejected A1 requests at 2 OCPUs / 12 GB, 1 OCPU / 8 GB, and 1 OCPU / 6 GB with `Out of host capacity`. The `kirio-agent-hub-us` network has an administrator-only SSH rule. The final inventory showed zero compute instances and zero boot or block volumes. Reuse that network for the next eligible allocation and keep the Windows worker active until the new host is ready.

If A1 capacity is unavailable, try a smaller eligible allocation in the same home region or another availability domain if the region has one. Do not silently upgrade the account or create a paid shape. An E2 Micro can host a small API/controller, but 1 GB RAM is not a replacement for a multi-app Android and browser execution host.

A spare Windows desktop can instead run the existing BlueStacks and browser stack. Transfer data with the same single-sender discipline, install the portable app and reauthenticate its services. The spare host, internet and power must stay on; the everyday laptop may be off. Configure unattended startup and power policy on that host with the user's approval. Keep a second device as a cold standby. Automatic dual active senders can duplicate messages and approvals.

If every home device must be off and no free cloud allocation is available, independent full execution needs another suitable cloud host. Without one, only provider APIs can run remotely; app-only automation remains unavailable. Choose a paid host only with an explicit spending limit and the required purchase approval.
