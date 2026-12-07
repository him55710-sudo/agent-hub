# Oracle Cloud에서 ReDroid 실행하기

## VM과 설치

Oracle Cloud 홈 리전에서 **Always Free eligible**로 표시되는 `VM.Standard.A1.Flex`에 Ubuntu 24.04 ARM64를 선택합니다. Ubuntu 22.04 ARM64도 지원합니다. 최신 Oracle 문서의 A1 무료 한도는 2 OCPU와 12GB 메모리이며, 무료 블록 스토리지 합계는 200GB입니다. 춘천 리전은 A1 생성 대상에서 제외됩니다. 유휴 Always Free VM은 Oracle이 회수할 수 있습니다. [Oracle Always Free 리소스](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)

OCI 수신 규칙에는 접속할 IP의 SSH 포트 22만 허용합니다. 로컬 레포 루트에서 스크립트를 복사해 실행합니다. `VM_IP`는 VM의 공인 주소입니다.

VM에서 Android, Hub, Chromium을 함께 설치하려면 저장소 원본을 VM 로그인 사용자 소유의 `/opt/agent-hub`에 복사하고 `/usr/bin/node`와 `/usr/bin/npm`에 Node.js 24를 설치한 뒤 다음 명령을 실행합니다. 복사할 때 `dashboard/node_modules`와 `dashboard/.next`는 제외합니다. 아래 ReDroid 설치기는 Docker Engine 28 이상을 확인합니다. 한 번 설치한 뒤 동일 명령을 다시 실행하면 기존 Android 데이터, Chromium 프로필, VM에서 만든 Hub 빌드를 재사용합니다.

```sh
sudo bash /opt/agent-hub/scripts/linux/Install-AgentHub.sh
```

Android만 VM에 두고 Windows Hub를 계속 실행하려면 다음 두 명령으로 Android만 설치합니다.

```sh
scp scripts/android/Install-OracleRedroid.sh ubuntu@VM_IP:~/
ssh ubuntu@VM_IP 'sudo bash ~/Install-OracleRedroid.sh'
```

설치기는 ARM64 ReDroid 14와 SHA-256을 확인한 MindTheGapps로 이미지를 빌드합니다. Android 부팅과 Google Play 스토어·Play 서비스의 패키지 등록을 확인해야 성공으로 종료합니다. Android 데이터는 VM의 `/var/lib/agenthub-redroid/data`에 유지되며, 실행 중인 컨테이너는 VM 재부팅 시 Docker가 다시 시작합니다. 설치기를 다시 실행해도 동일한 컨테이너와 데이터를 사용합니다. [ReDroid](https://github.com/remote-android/redroid-doc) · [MindTheGapps ARM64 릴리스](https://github.com/MindTheGapps/14.0.0-arm64/releases/tag/MindTheGapps-14.0.0-arm64-20250203_200051)

## 처음 한 번 로그인하기

PC에서 아래 SSH 연결을 열어 두면 로컬 포트 `15555`가 VM의 `127.0.0.1:5555`로 전달됩니다.

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:15555:127.0.0.1:5555 ubuntu@VM_IP
```

ADB와 scrcpy가 설치된 PC의 다른 터미널에서 Android 화면을 엽니다. Play 스토어에 로그인한 뒤 이 기기에 배정할 Pickle, Vooy 또는 Cue 앱을 설치하고 서비스 계정으로 로그인합니다. 앱별 설치·로그인 지원 여부는 실제 VM 화면에서 확인합니다. [Android Platform Tools](https://developer.android.com/tools/releases/platform-tools) · [scrcpy](https://github.com/Genymobile/scrcpy#get-the-app)

```sh
adb connect 127.0.0.1:15555
scrcpy -s 127.0.0.1:15555
```

## Agent Hub에서 ADB 주소 사용하기

터널에 연결하는 PC에서 Hub를 실행할 때 `AGENT_HUB_ADB_PATH`에 Android Platform Tools의 `adb.exe` 절대 경로를 지정합니다. Hub의 **AI 팀 → Android · 실제 앱 연결**에서 **기기를 사용할 앱**을 선택하고 **BlueStacks 5 App Player / ADB 터널**에 `127.0.0.1:15555`를 넣습니다. 연결 후 실제 채팅의 입력·전송·답변 요소를 저장합니다.

BlueStacks 5의 별도 인스턴스도 각 인스턴스가 표시하는 로컬 ADB 주소로 연결할 수 있습니다. 주소가 같은 앱은 순서대로 처리하고, 주소가 다른 기기는 병렬로 진행합니다. 한 기기는 한 주소로 등록하세요. 다른 기기로 앱을 옮기면 그 앱의 화면 연결을 다시 저장해야 합니다. 이미 보낸 요청의 초안·회신을 다시 확인하려면 당시 기기를 먼저 연결합니다. [BlueStacks 다중 인스턴스](https://support.bluestacks.com/hc/en-us/articles/360052834092-How-to-create-and-manage-instances-using-the-Multi-instance-Manager-on-BlueStacks-5) · [BlueStacks ADB 설정](https://support.bluestacks.com/hc/en-us/articles/23925869130381-How-to-enable-Android-Debug-Bridge-on-BlueStacks-5)

PC와 SSH 터널을 닫아도 VM의 Android는 계속 실행됩니다. Windows Hub가 실행 중일 때 터널을 통해 요청과 회신을 처리합니다.

부팅에 실패하면 VM에서 `sudo docker logs --tail 100 agenthub-redroid`로 확인합니다.

## Pickle과 Vooy 전용 기기

새 VM에서 `Install-AgentHub.sh --prepare-only --android-dedicated`로 앱별 기기를 준비합니다. Android만 설치할 때는 `Install-OracleRedroid.sh --device pickle`과 `Install-OracleRedroid.sh --device vooy`를 각각 실행합니다. 두 기기는 같은 Android 이미지와 서로 다른 컨테이너·계정 데이터를 사용합니다.

| 앱 | VM의 ADB 주소 | 컨테이너 |
| --- | --- | --- |
| Cue | `127.0.0.1:15555` | `agenthub-redroid-cue` |
| Pickle | `127.0.0.1:15556` | `agenthub-redroid-pickle` |
| Vooy | `127.0.0.1:15557` | `agenthub-redroid-vooy` |

PC에서 초기 로그인을 할 때 두 주소를 SSH로 전달합니다. 각 `scrcpy` 창에서 공식 앱을 설치하고 기존 계정의 대화 화면을 확인합니다.

```sh
ssh -N -o ExitOnForwardFailure=yes \
  -L 127.0.0.1:15556:127.0.0.1:15556 \
  -L 127.0.0.1:15557:127.0.0.1:15557 ubuntu@VM_IP
```

```sh
adb connect 127.0.0.1:15556
adb connect 127.0.0.1:15557
scrcpy -s 127.0.0.1:15556
```

다른 터미널에서 `scrcpy -s 127.0.0.1:15557`로 Vooy를 엽니다. Hub의 **BlueStacks 5 App Player / ADB 터널** 항목에 각 주소를 등록하면 Linux 감독 프로세스가 저장된 기기의 준비 상태를 각각 검사합니다. Google Play 패키지 등록, 실제 앱의 설치·인증, 실제 대화 회신을 순서대로 확인합니다. 기본 공용 기기를 사용하던 기존 설치에서는 그 기기와 데이터도 계속 사용할 수 있습니다.

## VM에서 Hub도 실행하기

Linux에 Node.js 24와 ADB를 설치하고 저장소를 `/opt/agent-hub`에 준비합니다. 저장소 소유자 계정으로 `cd /opt/agent-hub/dashboard && npm ci && NEXT_PUBLIC_AUTOSS_PORTABLE=1 npm run build`를 실행합니다.

```sh
getent passwd agenthub >/dev/null || sudo useradd --system --user-group --home-dir /var/lib/agent-hub --shell /usr/sbin/nologin agenthub
sudo install -m 0644 /opt/agent-hub/scripts/linux/agent-hub.service /etc/systemd/system/agent-hub.service
sudo systemctl daemon-reload
sudo systemctl enable --now agent-hub.service
sudo systemctl status agent-hub.service
```

VM의 Hub는 부팅할 때 시작하며, 프로세스가 종료되면 systemd가 다시 시작합니다. Hub가 실제 프로젝트 처리 주기를 시작한 뒤 서비스 준비 상태가 기록됩니다. 대시보드와 확장 연결 포트는 VM 내부에 바인딩됩니다. 대시보드를 열려면 `ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:39217:127.0.0.1:39217 ubuntu@VM_IP`로 터널을 연 다음 `http://127.0.0.1:39217`에 접속합니다. [systemd 서비스 설정](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html)

별도 감시 프로세스는 작업 엔진이 90초 이상 갱신되지 않으면 30초 간격으로 같은 상태가 유지되는지 확인합니다. 여러 확인에서 전달 중인 작업이 없을 때 Hub를 재시작합니다. 재시작 후 20분 동안 추가 자동 복구를 보류합니다. 응답 자체가 끊기면 전송 상태를 확인할 수 없어 재시작을 보류하며, 감시 결과는 `sudo journalctl -u agent-hub.service -n 30`에서 확인할 수 있습니다.

VM의 Hub는 전용 로컬 ADB 서버에서 등록된 Android 주소를 다시 연결합니다. VM 안에서 등록할 기본 주소는 `127.0.0.1:5555`입니다. 감시 프로세스가 해당 기기의 부팅 완료를 확인할 때까지 Cue·Pickle·Vooy의 새 Android 작업을 대기시킵니다. [ADB 명령어](https://android.googlesource.com/platform/packages/modules/adb/+/refs/heads/main/docs/user/adb.1.md)

VM은 2분마다 Hub·텔레그램 상태와 에이전트별 연결 확인 결과를 `/var/lib/agent-hub/ops/reports`에 기록합니다. 보고서의 `observedAllSixReadyMinutes`는 여섯 연결의 준비 상태가 모두 확인된 시간입니다. 실제 작업 회신은 프로젝트 결과와 요청 번호를 대조해 별도로 집계합니다. Poke는 개인 답장 탭과 최근 24시간 내 API 접수 기록을 확인합니다. 기록이 없거나 엔진 재시작을 사이에 둔 구간은 미관측 시간으로 표시합니다.

```sh
sudo -u agenthub /usr/bin/node /opt/agent-hub/scripts/linux/Get-HubContinuity.mjs
```

텔레그램 봇과 Poke 발송을 연결할 때는 VM의 루트 전용 파일에 토큰을 각각 저장하고 `sudo systemctl edit agent-hub.service`로 해당 파일을 연결합니다. 연결할 자격 증명에 해당하는 줄만 사용하세요. [systemd 자격 증명](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html#Credentials)

```ini
[Service]
LoadCredential=telegram-token:/etc/agent-hub/telegram-token
LoadCredential=poke-api-key:/etc/agent-hub/poke-api-key
```

새 텔레그램 봇을 연결하는 경우 서비스를 재시작한 뒤 VM에서 `node /opt/agent-hub/scripts/linux/Wait-AgentHub.mjs --connect-telegram`을 실행하고 표시된 코드를 봇 개인 대화에 입력합니다.

## Windows에서 기존 작업 옮기기

Windows는 운영을 계속하는 동안 VM에서 `sudo bash /opt/agent-hub/scripts/linux/Install-AgentHub.sh --prepare-only`로 의존성과 서비스를 설치할 수 있습니다. 이 모드는 VM의 Hub와 Chromium을 시작하지 않습니다. 실제로 옮기기 전 VM에 같은 봇의 토큰과 Poke API 키를 설정하고 두 Hub의 동작을 정지합니다. Windows에서는 `Agent Hub Watchdog` 예약 작업도 중지하고 비활성화해 전환 중 기존 Hub가 다시 실행되지 않도록 합니다.

작업이 진행 중인 대화에서 전송이 끝난 뒤, Windows 저장소 루트의 PowerShell에서 내보냅니다.

```powershell
$hub = Join-Path $env:LOCALAPPDATA 'Agent Hub'
$node = Join-Path $hub 'runtime/node-v24.22.3-win-x64/node.exe'
$bundle = Join-Path $env:LOCALAPPDATA ('agent-hub-transfer-' + (Get-Date -Format yyyyMMdd-HHmmss))
& $node ./scripts/linux/Move-HubState.mjs export (Join-Path $hub 'data') $bundle
if ($LASTEXITCODE -ne 0) { throw 'Agent Hub state export failed.' }
scp -r $bundle ubuntu@VM_IP:~/
```

VM에서 `uploaded`에 방금 복사한 묶음의 경로를 지정합니다. 가져오기는 파일 내용과 목록을 검증하고, 대상 `data`가 아직 없을 때 한 번에 설치합니다. VM의 두 서비스는 가져오기에 성공한 뒤 시작합니다.

```sh
uploaded=~/agent-hub-transfer-YYYYMMDD-HHMMSS
# data must not already exist. The import verifies the complete bundle, including
# SQLite and final-work files; do not copy only *.json.
sudo /usr/bin/node /opt/agent-hub/scripts/linux/Move-HubState.mjs \
  import "$uploaded" /var/lib/agent-hub/data &&
sudo chown -R -h agenthub:agenthub /var/lib/agent-hub/data &&
  sudo systemctl enable --now agent-hub.service agent-hub-browser.service
```

이전 작업의 요청 번호·발송 상태와 이미 연결된 텔레그램 그룹이 이어집니다. 서버는 토큰이 저장된 봇과 일치하는지 확인합니다. 묶음에는 작업 내용과 회신이 들어 있으므로 본인의 VM에 SSH로 전달합니다. Android와 Chromium은 VM에서 앱·대화에 다시 로그인하여 연결합니다. Windows의 기기 주소·ego 작업공간·호스트 자격 증명은 가져오기 대상에서 제외됩니다. VM이 새 텔레그램 요청을 받기 시작한 뒤 Windows로 되돌릴 때에는 VM을 먼저 정지하고 양쪽 요청 기록을 대조합니다.

기존 `data/browser-bridge.json`, `data/browser-jobs.json`, `data/projects.json`을 함께 옮기면, VM의 Chromium에서 기존 Dot 및 Instinct 대화를 각각 확인하고 연결할 때 같은 요청 번호와 발신 근거가 이어집니다. 이전 호스트가 이미 보냈거나 전송 여부가 불확실했던 요청은 회신을 확인합니다. 입력 준비 중이던 초안은 실제 대화에서 확인할 수 있도록 보류합니다. 새 주소로 연결하면 예전 요청은 그 주소로 이동하지 않습니다.

## Chromium 프로필을 VM 부팅 때 같이 시작하기

VM에 Chromium, `xvfb`, `xauth`, `x11vnc`를 설치합니다. Chromium은 Hub와 다른 전용 사용자로 실행하고, 로그인 상태와 확장을 같은 경로에 유지합니다. [Xvfb 실행 옵션](https://manpages.debian.org/bookworm/xvfb/xvfb-run.1.en.html)

```sh
getent passwd agenthub-browser >/dev/null || sudo useradd --system --user-group --create-home --home-dir /home/agenthub-browser --shell /usr/sbin/nologin agenthub-browser
sudo install -m 0644 /opt/agent-hub/scripts/linux/agent-hub-browser.service /etc/systemd/system/agent-hub-browser.service
sudo systemctl daemon-reload
sudo systemctl enable --now agent-hub-browser.service
```

Chromium 실행 파일이 기본 위치에 없다면 `/etc/agent-hub/browser.env`의 `AGENT_HUB_CHROMIUM_PATH`에 절대 경로를 지정합니다. 확장은 서비스를 시작할 때 전용 사용자의 고정 경로에서 로드되며, 기존 프로필은 그대로 이어집니다.

처음 로그인할 때만 VM에서 다음 명령으로 가상 화면에 연결합니다. VNC 비밀번호는 첫 명령이 직접 물어봅니다. [x11vnc 접속 옵션](https://manpages.debian.org/testing/x11vnc/x11vnc.1.en.html)

```sh
browser_dir=/home/agenthub-browser/snap/chromium/common/agent-hub
sudo -H -u agenthub-browser x11vnc -storepasswd "$browser_dir/vnc-passwd"
display=$(sudo cat /run/agent-hub-browser/display)
sudo -H -u agenthub-browser timeout 20m x11vnc -display "$display" \
  -auth "$browser_dir/Xauthority" -rfbauth "$browser_dir/vnc-passwd" \
  -listen 127.0.0.1 -localhost -rfbport 15900 -once
```

PC의 다른 터미널에서 `ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:15900:127.0.0.1:15900 ubuntu@VM_IP`로 연결하고 VNC 뷰어에서 로컬 15900 포트를 엽니다. VM Chromium에서 `http://127.0.0.1:39217`을 열어 브라우저 연결 키를 발급하고 확장에 저장합니다. 실제 Dot과 Instinct 대화를 각각 연결한 다음 [Poke 개인 대화](https://web.telegram.org/k/#@interaction_poke_bot)를 열어 **현재 Poke Telegram 답장 연결**을 누릅니다. Poke 발송에는 등록한 API 키를 사용합니다.

초기 연결 후 VNC를 닫아도 Chromium 서비스는 계속 실행됩니다. 다음 부팅 후 확장이 Hub와 연결되면 양쪽에 저장된 Dot·Instinct·Poke 탭이 열립니다. 새 WhatsApp 탭에 사용할 Instinct 연락처는 Hub에 등록할 수 있습니다. 실제 대화 이름과 입력칸이 확인되면 처리를 시작합니다. 이 VM에서 실제 여섯 서비스가 로그인되면 재부팅 뒤 요청과 회신이 이어지는지 확인합니다. [Chromium 세션 복원 옵션](https://github.com/chromium/chromium/blob/main/chrome/common/chrome_switches.h)
