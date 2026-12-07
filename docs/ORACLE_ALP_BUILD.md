# Oracle VM용 Agent Hub 브로커 빌드

대상은 Oracle Cloud Ampere A1의 Ubuntu 22.04 또는 24.04 ARM64입니다. VM에서 Node.js 24와 네이티브 의존성을 설치하고 대시보드를 빌드합니다. 기존 Hub 화면, 시스템 서비스, 브라우저와 Android 연결을 같은 소스로 준비할 수 있습니다. 브로커는 VM 내부 PostgreSQL을 사용합니다. [기존 Oracle 이전 절차](ALWAYS_ON_HANDOVER.md)

## 대시보드 빌드

새 VM에 `agent-hub-oci-arm64-alp-20261201.tar.gz`와 같은 이름의 `.sha256` 파일을 SSH로 복사합니다. 로그인 사용자가 아래 명령을 실행합니다.

```bash
cd "$HOME"
sha256sum -c agent-hub-oci-arm64-alp-20261201.tar.gz.sha256
mkdir -p "$HOME/agent-hub-alp-build"
tar -xzf agent-hub-oci-arm64-alp-20261201.tar.gz -C "$HOME/agent-hub-alp-build"
cd "$HOME/agent-hub-alp-build"
sudo bash scripts/linux/Bootstrap-AgentHub.sh
bash scripts/linux/Build-AgentHub.sh
```

빌드는 서비스를 시작하지 않습니다. 성공하면 `dashboard/.next/BUILD_ID`와 `dashboard/.next/agenthub-linux-arm64`가 생깁니다. 설치 전에는 새 빌드 폴더를 사용하세요. 이미 `/opt/agent-hub`에서 worker를 운영하는 VM이면 기존 이전 절차에 따라 발송을 마치고 교체합니다.

## 새 VM에서 운영 준비

운영 경로가 비어 있는 새 VM에서 로그인 사용자 소유의 `/opt/agent-hub`에 압축을 풉니다. 아래 순서로 서비스와 전용 PostgreSQL을 준비합니다. 준비 모드에서는 기존 Hub worker의 기동 상태를 유지합니다.

```bash
sudo install -d -o "$(id -un)" -g "$(id -gn)" /opt/agent-hub
tar -xzf "$HOME/agent-hub-oci-arm64-alp-20261201.tar.gz" -C /opt/agent-hub
cd /opt/agent-hub
sudo bash scripts/linux/Install-AgentHub.sh --prepare-only --android-dedicated
sudo bash scripts/linux/Install-AgentBroker.sh
```

브로커 설정은 PostgreSQL `agenthub` 클러스터를 준비합니다. 전용 Unix 소켓과 OS 계정 기반 인증을 사용하고, 앱 역할은 `agent_hub_broker` 데이터베이스의 `hub_broker` 스키마만 사용합니다. Ubuntu PostgreSQL과 systemd를 사용하므로 별도 관리형 DB 서비스 구독이 필요 없습니다. 새 VM의 비용은 Oracle 계정과 인스턴스 상태에 따릅니다. [Ubuntu PostgreSQL](https://ubuntu.com/server/docs/how-to/databases/install-postgresql/) · [Oracle Always Free](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)

빌드 묶음에는 기존 생산 데이터와 연결 자격 증명이 없습니다. 기존 운영 기록은 별도 이전 절차로 옮깁니다. 기존 노트북과 같은 계정으로 중복 발신하지 않도록 연결 검증과 주 실행기 전환을 계획합니다. 오너 브로커 토큰은 VM의 `/etc/agent-hub/broker-owner.token`에 보관하고, Hub 데이터 폴더에는 SHA-256만 기록합니다. Muse 외부 연결에는 승인한 HTTPS 경로와 계정 연결이 추가로 필요합니다. [브로커 계약과 Muse 연결](ALP_BROKER.md) · [실행기 이전](ALWAYS_ON_HANDOVER.md#state-and-service-sessions)

VM에서 worker를 시작한 뒤 SSH를 통해 로컬 `http://127.0.0.1:39217/api/agent-broker`의 `configured`를 확인합니다. `true`는 브로커 데이터베이스가 준비됐다는 뜻입니다. 브리지의 실제 발신, 서비스 회신, 수신 확인과 작업 완료는 각 스레드에서 따로 확인합니다.
