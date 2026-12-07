# Oracle ARM64 릴리스

이 패키지는 승인될 Ubuntu ARM64 VM에 설치할 서버 소스와 설치기입니다. VM에서 Node.js 24.22.3으로 `npm ci`와 production build를 실행합니다. Windows의 `node_modules`나 `.next`는 가져오지 않습니다. Windows Cue 앱을 대신하는 Cue용 Android도 준비할 수 있습니다. 실제 앱 설치·로그인·서비스 이용 가능성은 VM에서 확인합니다.

## 무료 사양과 네트워크

기준은 홈 리전의 Always Free 대상 A1, 2 OCPU·12GB, 부팅 디스크 50GB입니다. 기존 자원을 합산해 계정 한도를 확인합니다. 작은 할당의 6개 앱 동시 운용은 별도 부하 검증이 필요하며, 1GB·6GB 환경은 전체 팀 준비 검사에서 통과시키지 않습니다. 무료 정책과 자원 회수 조건은 [Oracle 공식 문서](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)를 확인합니다.

이 PC의 현재 관리자 IPv4 `/32`에만 SSH 22를 허용합니다. 기존 Terraform과 Phoenix 할당 스크립트가 이 규칙을 담당합니다. 배포 스크립트는 OCI 자원이나 방화벽을 만들지 않습니다. Hub 39217, 브라우저 연결, Android 15555~15557과 VNC는 공개하지 않습니다. 외부 웹 프런트엔드용 HTTPS 게이트웨이는 DNS·인증 준비 후 별도로 연결합니다.

## 패키지 만들기와 검증

저장소 루트에서 Node.js 24로 실행합니다. 출력은 공유 소스 폴더 밖의 새 디렉터리로 지정합니다.

```powershell
node scripts/cloud/Prepare-OracleRelease.mjs C:/path/to/agent-hub C:/path/to/new-output
```

결과는 `autoss-oracle-arm64-SOURCEHASH.tar.gz`, `.sha256`, `build-result.json`과 고정된 소스 스냅샷입니다. `oracle-release.json`은 모든 파일의 해시를 담습니다. `.env.local`, OCI 세션, SSH 개인키, Terraform 로컬 상태·변수, 사용자 작업 DB, 앱 로그인 세션은 들어가지 않습니다. Bash와 systemd 파일은 LF로 묶습니다. 생성 중 공유 소스가 바뀌면 성공 처리하지 않습니다.

## VM 준비

VM이 실제 생성되면 OCI 콘솔 등 신뢰할 수 있는 경로에서 호스트 키를 확인해 `known_hosts`에 등록합니다. 아래 스크립트는 저장된 호스트 키 확인을 강제합니다. `-WhatIf`는 SSH 연결이나 파일 업로드 없이 계획만 표시합니다.

```powershell
./scripts/cloud/Deploy-OracleRelease.ps1 -Archive C:/output/PACKAGE.tar.gz `
  -VmAddress VM_IP -IdentityFile C:/keys/owner_ed25519 -KnownHostsFile C:/keys/known_hosts
```

직접 설치할 때는 먼저 `.sha256`과 전송된 아카이브를 대조하고, `/opt/agent-hub`를 **새로** 로그인 사용자 소유로 만들고 해당 사용자로 압축을 풉니다. 기존 설치 위에 덮어쓰지 않습니다.

```sh
sha256sum --check PACKAGE.tar.gz.sha256
sudo install -d -o "$(id -un)" -g "$(id -gn)" /opt/agent-hub
tar -xzf PACKAGE.tar.gz -C /opt/agent-hub
sudo bash /opt/agent-hub/scripts/linux/Prepare-OracleVM.sh
```

준비기는 소스 해시·실제 아키텍처·RAM·디스크를 확인하고 `Build-AgentHub.sh`로 네이티브 빌드를 수행합니다. 재사용 마커에 소스 해시·Node 버전·CPU 아키텍처·build ID를 저장합니다. 소스나 lockfile이 바뀌었거나 Windows 빌드이면 재사용하지 않습니다. 실행 중인 Hub를 자동 정지하거나 덮어쓰지 않습니다.

Android 14는 고정된 ReDroid digest와 검증된 GApps를 사용합니다. 새 Docker는 공식 서명 저장소에서 설치하고, 기존의 오래된 Docker는 자동 교체하지 않습니다. Docker 로그는 컨테이너당 최대 30MB로 순환합니다. Android 준비는 순서대로 진행됩니다.

| 실제 에이전트 | VM 내부 ADB | 저장소 |
|---|---|---|
| Cue | 127.0.0.1:15555 | /var/lib/agenthub-redroid-cue/data |
| Pickle | 127.0.0.1:15556 | /var/lib/agenthub-redroid-pickle/data |
| Vooy | 127.0.0.1:15557 | /var/lib/agenthub-redroid-vooy/data |

설치 뒤 Android 부팅·Google Play 등록을 확인합니다. Cue·Pickle·Vooy는 각 실제 서비스에 로그인하고 정확한 대화를 연결해야 합니다. Dot·Instinct·Poke의 브라우저 세션도 VM에서 확인합니다. Play 설치·기기 호환성 요구를 우회하거나 다른 모델의 답변으로 해당 서비스를 대신하지 않습니다. 준비 모드는 Hub·Chromium 서비스와 텔레그램 폴링을 시작하지 않습니다.

## 기존 작업과 단일 발신자 전환

VM 준비 중에는 PC가 계속 유일한 작업자입니다. 앱·브라우저 로그인 프로필은 별도의 지속 경로에 준비합니다. 실제 이전에서는 PC의 새 발신을 보류하고 진행 중인 발신을 대조한 뒤 PC Hub와 watchdog을 정지합니다. 동일 봇을 두 호스트에서 동시에 폴링하지 않습니다.

`Move-HubState.mjs export`는 정지 상태를 요구합니다. SQLite, 결과 파일, 프로젝트, 대화·요청 번호와 Cue의 과거 전송 기록을 함께 보존합니다. 이 개인 작업 묶음은 공개 배포 패키지와 구분해 SSH로 전송합니다. VM의 `data`가 아직 없는 상태에서 **전체 묶음**을 import합니다. `*.json`만 골라 복사하지 않습니다. 토큰은 별도 root 전용 파일에 저장하고 `systemd LoadCredential`로 읽습니다. Windows DPAPI 파일을 Linux 인증 정보로 복사하지 않습니다. 상세 명령은 [상태 이전 절차](ORACLE_REDROID.md#windows에서-기존-작업-옮기기)를 따릅니다.

기존 Windows native Cue·Android·Ego에서 발송 여부가 불확실했던 요청은 원래 ID와 회신을 대조합니다. 서버에 새 연결이 생겼다는 이유로 자동 재발송하지 않습니다. 가져온 세션의 과거 회신으로 VM 검증을 통과시키지 않습니다.

## VM 인수 검사와 기록

VM 부팅 이후 생성한 새 팀 요청에서 Cue가 5개 동료 업무를 배정하고, 각 실제 서비스가 답한 뒤 Cue가 최종 결과를 취합하는지 검사합니다.

```sh
node /opt/agent-hub/scripts/linux/Verify-OracleRuntime.mjs NEW_TEAM_SESSION_UUID
sudo -u agenthub node /opt/agent-hub/scripts/linux/Get-HubContinuity.mjs
```

인수 검사는 read-only입니다. Windows 호스트, 부팅 전 세션, 요청 번호가 다른 회신, 접수만 된 작업, 빠진 동료, 미완료 취합은 통과시키지 않습니다. 실제 최종 문서의 품질도 확인합니다. 이후 PC 작업자와 PC 터널을 끈 상태에서 텔레그램 새 요청을 다시 시험하고, VM 재부팅 후에도 반복합니다. 검사기가 PC 종료를 자체 증명한 것처럼 표시하지 않습니다.

systemd가 장애 후 재시작하고 2분마다 연결·엔진 관측을 기록합니다. 24시간·30일 보고서는 **실제 축적한 관측과 회신**만 집계하며 빈 시간은 미관측으로 남습니다. 설치만으로 24시간·30일 실운영을 인증하지 않습니다. 외부 서비스의 이용 한도와 인증 만료도 실제 상태로 처리합니다.

문제가 생기면 VM 발신을 먼저 정지하고 두 호스트 기록을 대조한 후 PC를 복구합니다. PC를 먼저 켜서 두 작업자를 동시에 재개하지 않습니다.
