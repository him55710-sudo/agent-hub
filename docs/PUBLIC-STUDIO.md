# AUTOSS Studio

사용자는 Google 계정으로 워크스페이스에 로그인합니다. 자기 Hub에 에이전트 대화를 연결한 뒤 Studio에서 에이전트별 실행기 코드를 발급합니다. 팀과 역할을 정해 목표를 맡기면 각 에이전트의 결과를 모아 동료 검토와 최종 정리를 차례로 실행합니다. 웹을 닫아도 서버와 실행기가 켜져 있으면 작업은 계속됩니다.

## 공개 서비스의 구성

공개 입구는 `/welcome`, 개인 작업실은 `/studio`, 설치 안내는 `/studio/setup`입니다. `AUTOSS_STUDIO_ENABLED=1`로 같은 사이트에 공개 작업실을 켤 수 있습니다. 기존 Google OAuth 콜백을 그대로 사용하며, Google 계정의 고유 사용자 번호로 데이터와 실행기 권한을 분리합니다. 기존 개인 Hub의 계정 허용 목록은 그대로 유지합니다. 일반 사용자의 세션은 개인 Hub의 PC 프록시·프로젝트 API를 사용할 수 없습니다.

Vercel 배포는 Neon Postgres에 계정별 상태를 저장합니다. 데이터베이스의 계정 행을 잠근 동안 상태를 불러오고, 메모리 SQLite에서 검증된 작업 규칙을 적용한 뒤 같은 트랜잭션에서 기록과 실행기 코드 색인을 갱신합니다. 로컬 파일은 공개 서비스의 영속 저장소로 사용하지 않습니다. 실행기 코드 원문 대신 SHA-256만 저장하며, 교체·해제는 해당 계정의 상태와 함께 반영됩니다. 같은 계정의 동시 요청은 행 잠금으로 직렬화합니다.

Vercel 환경에는 `AUTOSS_STUDIO_ENABLED=1`과 `AUTOSS_STUDIO_DATABASE_URL`을 설정합니다. Neon Marketplace의 접두사로 만들어진 `AUTOSS_STUDIO_DATABASE_DATABASE_URL` 또는 `AUTOSS_STUDIO_DATABASE_POSTGRES_URL`도 지원합니다. 연결 문자열은 서버의 민감 환경 변수로 보관하고 브라우저에 전달하지 않습니다. 초기 저장 구조는 계정당 16MiB의 기록을 지원하는 기반 버전입니다.

`/api/studio/status`는 로그인·저장소 설정 유무와 설치 파일 준비 여부만 공개합니다. 연결 문자열·사용자 목록·작업 원문은 제공하지 않습니다. 실제 새 Google 계정의 가입과 사용자 소유 에이전트의 회신 검증은 별도로 기록합니다. 합성 실행기의 결과를 실제 에이전트 응답으로 표시하지 않습니다.

## 설치 파일 준비

저장소 루트에서 `node scripts/prepare-studio-assets.mjs`를 실행합니다. ZIP 생성에는 Python이 필요하며 `node scripts/prepare-studio-assets.mjs PYTHON_EXECUTABLE`로 경로를 지정할 수 있습니다. 개인정보가 제거된 개인 설치 소스, 사용자 안내, 실행기와 SHA-256 목록이 `dashboard/public/downloads`에 만들어집니다. `scripts/prepare-hosted.mjs`가 이를 공개용 소스에 포함합니다.

로그인한 사용자는 `/api/studio/download?file=hub`, `?file=guide`, `/api/studio/runner`에서 파일을 내려받습니다. 설치 안내는 Windows PC 기준이며, Ollama 실행기는 내 모델을 사용하는 별도 경로입니다. 사용자 비밀번호와 기존 운영자의 데이터·서비스 토큰은 배포 패키지에 들어가지 않습니다.

## 별도 Node 서버에서 실행하는 경우

Node.js 24 이상과 영속 디스크가 있는 별도 Node 서버에서 실행합니다. 공개 배포는 HTTPS를 사용합니다. 기존 개인 Hub와 OAuth 앱, 세션 시크릿, 데이터 디렉터리를 각각 분리합니다.

1. 별도 Google OAuth 앱에 공개 서비스 주소의 콜백 `/api/auth/callback/google`을 등록합니다.
2. 서버 환경에 아래 값을 설정합니다. `AUTOSS_STUDIO_DB`는 서버 계정만 접근하는 절대 경로를 사용합니다.

   | 변수 | 값 |
   | --- | --- |
   | `AUTOSS_STUDIO_ONLY` | `1` |
   | `AUTOSS_STUDIO_DB` | 예시 `/var/lib/autoss-studio/studio.sqlite` |
   | `NEXTAUTH_URL` | 공개 HTTPS 원본 주소 |
   | `NEXTAUTH_SECRET` | 32자 이상의 별도 무작위 시크릿 |
   | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | 공개 서비스 전용 OAuth 앱 |

3. `dashboard`에서 `npm ci`와 `npm run build`를 실행합니다. Linux 운영에는 [systemd 서비스](../scripts/linux/autoss-studio.service)를 사용할 수 있습니다. 전용 사용자와 경로를 만든 뒤 OAuth 값을 관리자만 읽는 `/etc/autoss-studio.env`에 저장하고, HTTPS 리버스 프록시를 서버의 `127.0.0.1:39251`에 연결합니다. 프록시에서 `X-Forwarded-Host`와 `X-Forwarded-Proto`를 공개 요청 기준으로 설정합니다. 개발 중에는 `npm run start`로 실행할 수 있습니다.
4. `/studio`로 접속합니다. 스튜디오 모드에서는 기존 PC·Notion·GitHub·개인 프로젝트 API가 노출되지 않습니다. SQLite 파일은 영속 볼륨에 저장하고 SQLite 온라인 백업 절차로 보관합니다.

이 SQLite 배포는 단일 쓰기 호스트용입니다. Vercel에서는 위의 Postgres 저장 방식을 사용합니다. 각 단계의 회신 기한은 30분입니다. 기한이 지나면 회신한 에이전트가 두 명 이상일 때 검토를 진행하고, 누락된 회신은 미응답으로 표시합니다. 회신이 두 건 미만이면 목표가 보류되며 화면에서 재개할 수 있습니다. 실제 에이전트가 승인이나 보류를 요청하면 해당 원문을 보존하고 후속 단계를 멈춥니다.

## 에이전트 연결

1. PC나 모바일에서 **Google로 가입·로그인**합니다. 처음 로그인하면 자기 워크스페이스에 들어갑니다. 모바일에서는 하단의 **계정 연결**, **팀 · 목표**, **작업 기록**으로 이동합니다.
2. **계정 연결**에서 에이전트를 열고 **공식 가입·로그인**을 선택합니다. 계정 준비가 끝나면 PC의 AUTOSS Hub에서 사용할 실제 대화를 연결합니다.
3. Studio에서 해당 에이전트의 **연결 코드 발급**을 선택합니다. 실행기마다 한 에이전트를 할당합니다. **PC에서 실행 방법**에서 다운로드와 명령을 확인할 수 있습니다.
4. 개인 PC 또는 해당 에이전트가 연결된 서버에서 공개 Studio 주소와 코드를 환경 변수로 전달하고 실행합니다. 아래 예시에서는 터미널 프롬프트에 코드를 입력합니다.

   ```powershell
   $env:AUTOSS_STUDIO_URL = 'https://studio.example.org'
   $env:AUTOSS_STUDIO_RUNNER_TOKEN = Read-Host 'Studio 연결 코드'
   node scripts/studio-runner.mjs
   ```

   기본 로컬 Hub 주소는 `http://127.0.0.1:39217`입니다. 별도 루프백 포트라면 `AUTOSS_LOCAL_HUB`를 설정합니다. Studio와 PC Hub를 업데이트한 뒤 Studio에서 최신 실행기를 받으세요. Hub는 실행기가 갱신한 15초 이내의 권한으로 발송합니다. 브라우저를 닫은 뒤에도 계속 실행하려면 실행기를 서비스로 등록하고 코드를 서비스 계정의 시크릿 저장소에 둡니다.

5. Studio에서 연결 코드를 발급한 에이전트 2~12개를 골라 역할과 목표를 입력합니다. 작업을 받을 수 있는 팀원이 두 명 이상이면 시작할 수 있습니다. 작업 기록에서 단계별 수신과 실제 회신을 펼쳐 볼 수 있습니다.

Studio는 앱 비밀번호를 수집하지 않습니다. Cue, Pickle, Vooy, Dot, Instinct, Poke의 실제 사용 가능 여부, 로그인 방식, 한도는 사용자 실행기에 연결한 서비스에 따릅니다. Studio의 실행기 코드가 유출되면 해당 에이전트의 **연결 해제**를 누르고 새 코드를 발급합니다. 이미 서비스에 제출된 작업은 해당 서비스에서 관리합니다.

## 기본 목록 밖의 에이전트 추가

**내 에이전트 추가**에서 이름과 설치한 Ollama 모델 이름을 등록합니다. 실행 명령은 기본 에이전트와 같으며 `AUTOSS_STUDIO_RUNNER_DRIVER`를 `ollama`로 설정합니다. 이 실행기는 기본 주소 `http://127.0.0.1:11434`의 설치 모델을 확인한 다음 작업을 받습니다. 주소는 `AUTOSS_OLLAMA_URL`로 지정할 수 있고 루프백 주소를 사용합니다. [Ollama 설치](https://ollama.com/download) · [Ollama 채팅 API](https://docs.ollama.com/api/chat)

등록한 이름과 모델은 자기 계정의 목록에만 표시됩니다. 기본 에이전트와 추가한 로컬 에이전트를 한 팀에 섞을 수 있습니다. 모바일에서 목표와 역할을 바꿀 때도 실행기는 연결된 PC나 서버에서 작동합니다.

## 검증

`dashboard`에서 `npm test`로 계정 격리, 코드 폐기, 작업 복구, 동료 검토, 보류 규칙을 검사합니다. 공개 개통 전 두 사용자 계정과 각자의 실제 서비스 세션으로 로그인부터 회신 표시까지 확인합니다.

## Windows 백그라운드 연결과 기록 관리

계정 연결 화면에서 `autoss-runner-windows.zip`을 내려받아 압축을 풀고 `Manage-StudioRunner.ps1 -Action Connect -StudioUrl https://내_작업실_주소`를 실행합니다. 코드는 보안 입력 요청에 붙여넣습니다. Hub의 Node.js 24 또는 PC의 Node.js 24 이상을 사용하고, Windows .NET 컴파일러로 숨김 실행기를 준비합니다. 관리자 권한 없이 현재 사용자의 Windows 시작프로그램 바로가기로 로그인 후 다시 시작합니다. Windows 설정에서 시작 앱을 허용해야 합니다.

연결 정보는 `%LOCALAPPDATA%/AUTOSS Studio`에 보관합니다. 코드는 DPAPI로 현재 사용자와 PC에 묶어 암호화하고 예약 작업 인수에는 넣지 않습니다. `-Action Status`는 ID와 로그 위치를 표시합니다. `-Action Disconnect -Id 연결_ID`는 해당 자동 시작과 로컬 자격증명을 제거하고 클라우드 코드도 폐기합니다. 네트워크 장애라면 웹에서도 연결을 해제합니다. PC 종료·절전과 앱 로그아웃 상태에서는 실제 앱 작업이 진행되지 않습니다.

`/privacy`, `/terms`, `/help`는 로그인 없이 읽을 수 있습니다. 공개 문의 이메일은 서버 환경 변수 `AUTOSS_SUPPORT_EMAIL`로 설정합니다. Google에는 기본 로그인 권한 `openid email profile`만 요청합니다. Google Cloud의 게시·브랜딩 상태도 배포와 별도로 점검합니다.

작업실 관리에서 전체 기록을 JSON으로 내려받거나 자기 작업실 기록과 연결을 삭제할 수 있습니다. 내보내기 파일에는 실행기 코드·해시·임대 권한을 넣지 않습니다. 실행 중인 목표는 먼저 일시정지해야 개별 삭제할 수 있습니다. 삭제 후 오래된 코드·임대로 회신을 복원할 수 없고, 다른 계정의 자료는 변경하지 않습니다. 이미 외부 서비스에 전달한 자료는 해당 서비스에서 별도로 관리합니다.
## 기존 회신 복구

실행기는 서비스 상태 검사가 실패해도 이미 받은 실제 회신을 별도로 확인한다. `pending-replies`는 해당 연결의 계정·에이전트에 속한 작업 번호만 돌려주고, `reconcile-reply`는 검증한 기존 회신을 원래 작업에 기록한다. 이 경로는 로컬 발송 권한을 만들거나 대화를 재활성화하지 않는다. 다른 계정·역할, 유효한 진행 중 임대, 만료된 작업, 기존 회신 변경은 거부한다. 일시정지한 목표에 회신을 복구해도 다음 단계를 시작하지 않는다.

로컬 Hub의 `GET /api/agent-messages?session=…&view=receipt`는 저장한 해당 대화만 읽는다. 제공자 상태 검사와 작업 엔진 시작을 생략하므로 중단된 외부 서비스가 기록 조회를 막지 않는다.

