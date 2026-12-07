# Cue, Pickle, Vooy 연결 조사

2026년 12월 1일 기준. Cue는 전용 웹훅과 Gmail 회신, Vooy는 공식 웹, Pickle은 정식 Android 앱을 연결하는 구성이 가장 직접적입니다. 각 경로의 완료 조건은 같은 요청 번호로 실제 서비스 회신을 수신하는 것입니다.

| 서비스 | 확인된 인터페이스 | Hub에서 적용할 경로 | 남은 실계정 검증 |
| --- | --- | --- | --- |
| Cue · Lago | Cue 지원 답변에서 전용 웹훅 URL과 인증 헤더 안내 | 로컬 Hub에서 인증 저장, 요청 한 건, 같은 ID의 Gmail 결과 확인 | `autoss-main`의 트리거 전용 인증값 발급과 실제 결과 발송 |
| Pickle · `com.pickle.client` | 공식 Android/iOS, 클라우드 웹 작업, 연결된 계정, 예약 작업 | Google Android Emulator 또는 기존 Linux ReDroid의 실제 앱을 Hub에 연결 | 새 환경에서 기존 계정 로그인, 한글 원문 입력, 긴 답변 수집 |
| Vooy · `com.vooy.mobile` | 공식 웹과 Android/iOS | 공식 웹에서 채팅 대상과 수신 UI를 확인한 뒤 기존 브라우저 연결 구조 확장 | 사용자 계정의 웹 채팅, 보낸 말풍선, 같은 ID의 실제 답변 |

## Cue 검증

Windows Hub는 트리거 전용 URL과 인증 헤더를 Windows 자격 증명 보호 기능으로 암호화합니다. [Hub 서비스 설정](http://127.0.0.1:39217/#services)이나 아래 CLI에서 같은 검증 기능을 사용할 수 있습니다. CLI는 인증값 입력을 화면에 표시하지 않으며 Hub의 로컬 주소에만 전송합니다.

```sh
node scripts/CueWebhook.mjs status
node scripts/CueWebhook.mjs configure
node scripts/CueWebhook.mjs verify
```

`configure`는 Cue에서 실제 발급한 값을 입력받습니다. `verify`는 인증이 구성된 때만 Hub에 한 건을 등록하고 받은 결과를 조회합니다. HTTP 접수와 회신 확인은 별도 상태입니다. 테스트는 `11+17`의 값 `28`과 일치하는 요청 번호를 결과 Gmail에서 찾습니다. `reply`가 확인된 뒤 Hub에서 **새 프로젝트에 웹훅 사용**을 선택할 수 있습니다. Cue 계정이 메일 발송 확인을 요구하면 실제 메일이 도착할 때까지 회신은 대기 상태입니다. [Cue 지원팀 답변](https://mail.google.com/mail/u/?authuser=him55710%40gmail.com#all/1a211254c12a5e42)

## Pickle의 공개 코드와 적용 범위

Pickle은 대화와 작업을 서버에서 처리하고, 웹 작업에는 서버 쪽 별도 브라우저를 사용합니다. 연결 계정의 자격 증명은 AWS Nitro Enclave에서 사용합니다. 공개 저장소에는 Rust의 보안 실행기·검증기와 기기 측 JavaScript가 있습니다. 사용자의 Pickle 채팅 UI와 에이전트 실행기는 별도 제품 구성요소입니다. [Pickle 공식 기술 설명](https://pickle.com/how-your-pickle-protects-your-privacy) · [공식 credential-enclave](https://github.com/pickle-com/credential-enclave) · [Google Play](https://play.google.com/store/apps/details?id=com.pickle.client)

`pickle-air-mcp`는 Python stdio MCP에서 동봉 CLI를 호출하고, 로컬 ADB로 사용자가 로그인한 Pickle 앱을 조작합니다. 저장소는 채팅방 식별, 요청 ID 중복 방지, 입력 검증, 복사 및 스크롤을 통한 긴 응답 수집, 첨부파일, 사용량 읽기를 공개합니다. 저자는 Google Play 이미지가 있는 Android 13 Emulator를 창 없이 쓰는 방법도 제공합니다. 다만 현재 소스의 비ASCII 입력은 macOS와 Swift를 먼저 요구합니다. Windows·Linux에서 한국어를 보내는 경로에는 Hub의 기존 Android 원문 입력 도구를 사용하도록 연결했고, 긴 응답과 첨부는 실기기에서 각각 검증해야 합니다. [Pickle Air MCP](https://github.com/veryhungryface/pickle-air-mcp) · [한글 입력 코드](https://github.com/veryhungryface/pickle-air-mcp/blob/main/pickle_cli/core.py#L243-L265) · [저자 검증 범위](https://github.com/veryhungryface/pickle-air-mcp/blob/main/TESTING.md)

- **Windows** · Google Play 이미지가 있는 Android 가상 기기에 Pickle을 설치하고 본인 계정으로 로그인합니다. 소스에 추가된 **Google Android Emulator**와 **Pickle 전용 기기**를 선택합니다. 예시 기본 주소는 에뮬레이터 콘솔 포트 `5556`에 대응하는 `127.0.0.1:5557`입니다. Hub는 별도 로컬 ADB 서버 포트 `5039`와 Android SDK의 `platform-tools`를 사용합니다. SDK 위치는 `ANDROID_HOME`, `ANDROID_SDK_ROOT`, Windows 기본 설치 위치 순으로 찾으며, `AGENT_HUB_SDK_ADB_PATH`로 실행 파일 절대 경로를 지정할 수 있습니다. Hub에 기기와 실제 채팅 화면을 등록한 뒤 같은 ID로 원문 전송과 수신을 확인합니다. [공식 에뮬레이터 CLI](https://developer.android.com/studio/run/emulator-commandline) · [AVD 생성 안내](https://developer.android.com/studio/run/managing-avds)
- **Linux 서버** · 저장소의 ReDroid 설치기가 ARM64 Android 14와 Google Play를 준비합니다. 이 경로는 이미 Hub의 로컬 ADB 연결을 사용합니다. 부팅, Play 스토어 설치, 기존 계정 로그인, 기존 대화 열기까지 성공한 뒤 Pickle 전용으로 바꿉니다. [ReDroid](https://github.com/remote-android/redroid-doc) · [Hub의 ReDroid 운영 문서](ORACLE_REDROID.md)
- **Linux 데스크톱** · Waydroid는 Linux에 Android를 컨테이너로 실행하고 앱 창을 제공합니다. 직접 보고 조작하는 데 쓸 수 있습니다. Google Play 이미지와 Pickle 계정 로그인을 먼저 확인해야 합니다. [Waydroid 문서](https://docs.waydro.id/)
- **웹처럼 보기** · Hub의 채팅과 작업 상태가 주 인터페이스입니다. 화면이 필요한 작업은 `scrcpy`로 실제 기기를 보거나, Tango ADB의 스트리밍 구성요소를 참고해 인증된 Hub 세션 안에서 미리보기와 입력을 제공합니다. ADB 연결은 로컬 실행기에 둡니다. [scrcpy](https://github.com/Genymobile/scrcpy) · [Tango ADB](https://github.com/yume-chan/ya-webadb)
- **앱을 열지 않는 예약 경로** · Hub에 Pickle용 Gmail 초안과 예약 문구가 이미 있습니다. 공식 연결 기능으로 전용 메일함에 접근할 수 있는 경우 예약 작업이 새 요청을 읽고 같은 스레드에 결과를 남기도록 검증할 수 있습니다. 예약 주기, 플랜 사용량, 연결 권한 만료가 지연 요인입니다. 실시간 대화에는 앱 송수신 경로가 필요합니다. [앱 연결](https://www.pickle.com/help/connect/add-connection) · [예약 작업](https://www.pickle.com/help/tasks/scheduled)

Windows에서 SDK를 기본 위치에 설치하고 `HubPickle`이라는 Google Play AVD를 준비한 경우의 명령입니다. 첫 로그인은 창에서 진행합니다. 나중에 같은 AVD를 다시 실행할 때 창이 필요 없으면 `-no-window`를 추가합니다.

이 PC에는 Google 공식 도구, 에뮬레이터, Google Play 포함 Android 13 이미지를 설치했습니다. `HubPickle`과 `HubVooy`는 같은 시스템 이미지를 사용하며 각각 독립된 앱 데이터와 기기 주소를 갖습니다. `HubPickle`을 부팅하고 Hub의 연결 검사로 `127.0.0.1:5557`을 확인했습니다. 첫 실행은 Google Play 로그인과 서비스 앱 로그인이 필요합니다. `HubVooy`를 실행할 때는 콘솔 포트 `5558`, Hub ADB 주소 `127.0.0.1:5559`를 사용합니다. 앱 설치와 기존 대화 확인 후에 해당 에이전트의 기기 설정을 전환합니다. [Android SDK 라이선스](https://developer.android.com/tools/sdkmanager#accept-licenses)

```powershell
$androidSdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
$env:ANDROID_ADB_SERVER_PORT = '5039'
& "$androidSdk\platform-tools\adb.exe" start-server
& "$androidSdk\emulator\emulator.exe" -avd HubPickle -port 5556
```

## Vooy 웹 도입

공식 안내는 모바일과 웹을 통해 서비스를 제공하는 구조를 설명합니다. 12월 1일 이 PC의 로그인된 공식 웹에서 서비스 연결, 레시피 둘러보기, 내 레시피를 확인했습니다. 이 화면에서 1:1 대화 입력칸이나 대화 목록은 확인하지 못했습니다. Hub는 1:1 메시지에는 현재 등록된 Vooy Android 앱을 사용합니다. 웹 채팅이 계정에 제공되면 채팅방 ID, 입력칸, 내가 보낸 말풍선, Vooy 답변, 승인 카드를 확인합니다. 공개 문서에서 외부용 메시지 API·MCP·Linux 네이티브 CLI는 확인되지 않았습니다. [Vooy 웹 앱](https://app.vooy.com/) · [Vooy 공식 서비스 구조](https://vooy.com/en/docs/privacy/2026-10-30)

Vooy 웹에서 업무 요청 한 건과 결과 수신을 확인하면 그때 Vooy의 Android 작업 경로를 웹으로 전환합니다. Pickle 웹 화면은 정식 앱과의 브리지로 제공하고, 결과를 받은 실행기만 완료 근거로 사용합니다.
