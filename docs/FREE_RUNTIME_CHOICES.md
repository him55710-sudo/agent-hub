# autoss 무료 실행 환경 선택

확인일: 2026-11-25, 한국 시간. 현재 선택은 **Windows 로컬 실행 + ego(lite) 보조 브라우저**입니다. Oracle로 전체 앱을 옮기지 않습니다.

## 비교

| 항목 | ego(lite) | Oracle Always Free |
| --- | --- | --- |
| 제공하는 것 | 내 PC의 Chromium 브라우저와 에이전트용 조작 도구 | 클라우드 VM·스토리지·네트워크 |
| 무료 범위 | 개인용 앱·브라우저 시간 무료. Codex·모델 사용량은 별도 | A1 월 1,500 OCPU 시간·9,000 GB 시간, 약 2 OCPU·12 GB. 부트·블록 볼륨 합계 200 GB |
| PC가 꺼진 뒤 실행 | 중단됨 | 클라우드에서 실행 가능. 무료 자원 용량 부족·유휴 회수 가능 |
| 현재 Windows BlueStacks·ADB | 같은 PC의 기존 브리지 유지 | 현재 Windows 앱과 로컬 ADB를 그대로 실행할 수 없음. 별도 실행 구조 필요 |
| Dot·WhatsApp 웹 작업 | 같은 PC의 실제 로그인과 작업별 Space를 사용할 수 있음. 실제 계정 확인 필요 | 별도 클라우드 브라우저와 로그인·권한·보안 연결 필요 |
| 지금 적합한 용도 | 기존 autoss에 웹 작업 도구 추가 | 향후 독립적인 서버·웹훅·백업용으로 별도 검토 |

Oracle의 예전 4 OCPU·24 GB 설명을 현재 무료 한도로 사용하지 않습니다. 현재 공식 문서는 2 OCPU·12 GB를 안내합니다. 무료 계정에서 업그레이드나 유료 자원을 만들지 않습니다.

## 적용 방식

1. Cue·Pickle·Vooy는 기존 BlueStacks → ADB → 실제 앱 경로를 유지합니다.
2. ego(lite)는 Codex의 웹 작업용 보조 브라우저로 추가합니다. 설치만으로 autoss의 Dot·Instinct 전송 경로가 바뀌지는 않습니다.
3. 첫 실행 설정과 로그인 자료 이전은 사용자가 앱에서 선택합니다. 다른 브라우저의 쿠키·비밀번호 파일을 스크립트로 추출하지 않습니다.
4. 설정을 마친 뒤 설치된 `ego-browser skill` 안내를 읽고 공용 페이지 → 로컬 autoss → 허용된 실제 대화 순서로 검증합니다. 앱 설치, 브라우저 연결, 실제 서비스 왕복을 서로 구분해 보고합니다.
5. 기존 Codex 로그인과 포함 사용량을 사용합니다. 별도 유료 모델 API 키를 추가하지 않습니다. ego(lite)가 Codex나 외부 서비스의 사용량 한도를 늘려 주지는 않습니다.
6. Windows 베타가 안정적으로 작동하는지 확인한 뒤에만 지속적인 웹 전달에 사용합니다. 기존 앱·데이터·검증된 ADB 전송을 대체하지 않습니다.

## 현재 상태

공식 사이트에서 Windows 설치 파일을 내려받았으며 버전 0.6.3.17과 CITRO LABS PTE. LIMITED의 유효한 Authenticode 서명을 확인했습니다. 사용자 설치 승인과 첫 실행 설정 후 공식 Windows 런타임으로 공용 페이지·로컬 autoss·개인 Dot·WhatsApp을 열었습니다. 개인 Dot과 Instinct는 기존 로그인과 빈 실제 입력칸이 확인됐습니다. 설치 경로는 `C:\Program Files\Citro Labs\ego lite\Application\ego.exe`입니다.

Hub의 **Dot 웹 · Instinct WhatsApp 연결**에서 같은 ego 작업공간을 등록합니다. 등록은 실제 두 대화의 주소·수신자·입력칸을 확인한 뒤에만 저장합니다. 프로젝트와 3분할 작업의 실제 서비스 요청은 해당 경로로 전달합니다. 이 경로는 새 유료 모델 API를 사용하지 않습니다.

전송 직전 원문을 대조하고, 클릭 이전에 전송 경계를 디스크에 남깁니다. 전송이 불확실하면 다시 클릭하지 않고 실제 발신 원문을 관찰합니다. 다른 상대·초안·사용자 제어 전환·닫힌 작업공간에서는 멈춥니다. 실제 발신 원문과 현재 요청 번호의 서비스 완료 회신을 모두 확인해야 다음 담당자에게 넘기고 Notion에 기록합니다. 기존 메일·확장 요청은 ego로 자동 전환하지 않습니다.

작업이 끝나면 대화 탭을 남기고 작업공간을 사용자에게 돌려줍니다. 새 Hub 요청을 받으면 등록한 같은 작업공간에서 대화를 다시 확인합니다. 페이지가 이동했거나 계정·화면이 달라졌다면 연결 설정에서 실제 대화를 다시 확인하세요. ego 등록은 무한 사용량이나 여섯 서비스 전체의 작업 완료를 의미하지 않습니다.

준비 상태는 다음 읽기 전용 검사로 확인합니다.

```powershell
.\scripts\windows\Test-FreeRuntime.ps1
```

이 읽기 전용 검사는 브라우저 실행 명령, 로컬 Hub·ADB 상태, 앱별 기기 설정을 확인합니다.

`androidConfiguredDevices`는 Hub에서 화면 요소까지 연결한 앱을 로컬 기기별로 보여 줍니다. `appPlayer`는 BlueStacks 5 다중 인스턴스 관리자의 설치 여부, 설정에 나타난 인스턴스 수, 실행 중인 플레이어 수, ADB 설정을 별도로 보여 줍니다. 새 기기를 연결할 때는 인스턴스에서 실제 앱을 열고 로그인과 입력·전송·회신을 확인한 뒤에 담당 앱을 옮깁니다. 이미 발송된 요청은 처음 발송한 기기에서 회신을 추적합니다. [BlueStacks 다중 인스턴스](https://support.bluestacks.com/hc/en-us/articles/360052834092-How-to-create-and-manage-instances-using-the-Multi-instance-Manager-on-BlueStacks-5)

## 공식 근거

- [ego(lite) 개인용 무료 범위](https://lite.ego.app/enterprise)
- [ego(lite) Windows 소개](https://www.egolite.ai/document/en/docs/windows/product-introduce)
- [Windows 설치·첫 실행 안내](https://www.egolite.ai/document/en/docs/windows/quick-start)
- [공식 Windows 설치 지침](https://github.com/citrolabs/ego-lite/blob/main/skills/ego-browser/references/install-windows.md)
- [Oracle Always Free 현재 한도와 유휴 회수 조건](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)
