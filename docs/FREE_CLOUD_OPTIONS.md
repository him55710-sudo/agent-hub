# PC 없이 실행할 무료 클라우드 검토

확인일: 2026-11-29, 한국 시간. 이 문서는 배포 완료 기록이 아닙니다. 현재 공개 autoss의 실행기는 기존 Windows PC입니다.

| 후보 | 무료 조건 | 현재 autoss에 적용할 수 있는 범위 | 확인 결과 |
| --- | --- | --- | --- |
| Oracle A1 | 홈 리전에서 합계 2 OCPU·12GB, 200GB 블록 저장소 한도 | Ubuntu ARM64에서 Android·브라우저·프로젝트 실행기를 시험할 후보 | 이 계정의 홈은 도쿄. AD-1의 2/12, 1/6 요청이 모두 용량 부족. 다른 리전으로 Always Free 컴퓨트를 옮길 수 없음 |
| Cloudflare Workers Free | 일 100,000 요청, 요청당 CPU 10ms, 메모리 128MB | API 호출, 웹훅 수신, 별도 영구 저장소를 통한 기록·승인 처리를 설계할 수 있음 | 로그인 필요. 일반 VM이나 현재 Android 실행기를 대신하지 않음. Containers는 Workers Paid 요금 필요 |
| AWS Free account plan | 신규 자격이 있으면 기본 $100, 활동으로 최대 $100 추가. 최대 6개월 또는 크레딧 소진까지 | 실제 VM에 브라우저와 앱 실행기를 검증할 후보 | 로그인 화면을 열었음. 계정 자격·Free plan·잔액·허용 사양은 로그인 후 확인 필요. 영구 무료 서버로 표현하지 않음 |
| Google Cloud | 신규 자격이면 $300·90일 체험. 별도로 일부 미국 리전의 e2-micro 무료 사용량 | 체험 크레딧이 유효하면 큰 VM 검토 가능. 작은 무료 VM을 전체 Android 스택의 대체품으로 보지 않음 | 기존 AUTOSS Kirio 프로젝트는 결제 계정 미연결. 별도 활성 결제 계정은 유료 계정으로 표시됨. 무료 크레딧 잔액은 아직 확인하지 못함 |
| Azure | 신규 체험 $200·30일, 이후 일부 VM 무료 사용량은 12개월 조건 | 체험 기간의 실행기 후보 | 이 계정의 신규 자격·사용 가능한 VM 사양·디스크/네트워크 조건은 미확인 |
| Render Free | 무료 웹 서비스가 유휴 15분 후 정지, 로컬 파일은 재시작 시 유실 | 외부 저장소를 쓰는 가벼운 API 시험 | 현재 파일 기반 영구 기록과 Android 상시 실행기의 직접 대체 경로로 선택하지 않음 |

## 11월 29일 추가 확인과 선택

- Oracle 공식 문서는 Always Free 컴퓨트를 홈 지역에서만 만들 수 있다고 명시합니다. 따라서 기존 도쿄 홈 지역 계정에서 다른 지역을 선택해 같은 무료 VM을 만드는 경로는 사용할 수 없습니다. 도쿄의 기존 `Out of host capacity`는 프로젝트 디스크가 가득 찼다는 뜻이 아니라 호스트 자원 배정 실패입니다. 이 회차에 다른 지역 VM이나 유료 VM을 생성하지 않았습니다.
- AWS 공식 Free account plan은 최대 6개월 또는 크레딧 소진 시까지이며, 만료되면 계정과 자원이 정지될 수 있습니다. EC2의 `Free tier eligible` 표시는 영구 무료 VM을 뜻하지 않습니다. 실제 계정의 플랜·크레딧·허용 인스턴스·종료일을 확인한 뒤 사양을 정합니다. 현재 AWS 콘솔은 로그인 화면이며 계정 자격은 확인하지 못했습니다.
- Cloudflare Workers Free의 한도는 일 100,000 요청, CPU 10ms/요청, 메모리 128MB입니다. SQLite Durable Objects는 Free 플랜에서도 가능하여 명령·승인·기록을 저장하는 별도 제어 서버 후보입니다. 현재 파일 기반 Node 실행기와 Android 컨테이너를 그대로 올리는 환경은 아닙니다. Containers는 Workers Paid를 요구하고, 무료 Browser Rendering/Browser Run은 일 10분으로 상시 메신저 감시에 맞지 않습니다. Cloudflare 대시보드는 로그인 화면까지 확인했습니다.
- Google Cloud의 일부 미국 지역 e2-micro 무료 사용량과 신규 고객의 90일 체험은 서로 다른 조건입니다. 기존 계정이 신규 체험 대상이라는 증거 없이 큰 VM을 만들지 않습니다. 작은 VM 하나로 세 Android 앱과 브라우저를 안정적으로 운용할 수 있다고 가정하지 않습니다.

우선 경로는 **AWS Free plan 확인 → 그 플랜에서 허용하는 실제 VM과 앱 실행 가능성 검증 → 상태 이전 → 기존 PC를 끈 인수 시험**입니다. Free plan이 없다면 과금 가능한 계정으로 자동 진행하지 않습니다. 장기적인 무료 운용은 Oracle 홈 지역의 A1 확보와 병행 검토하고, Cloudflare에는 API로 동작 가능한 기능부터 별도로 옮길 수 있습니다.

남는 노트북이나 데스크톱을 전용 실행기로 쓰면 주로 사용하는 PC는 꺼도 됩니다. 다만 그 전용 기기와 인터넷은 켜져 있어야 하므로 완전한 클라우드 이전과 구분합니다. 기존 `artifacts/autoss-spare-host-20261128.zip`은 이 경로의 준비물이며, 실제 설치·로그인·인수 시험 완료를 의미하지 않습니다.

## 다음 진행 순서

AWS 로그인 후 계정 플랜과 크레딧을 먼저 확인합니다. Free plan을 이용할 수 없다면 유료 플랜으로 전환하지 않습니다. Google Cloud의 기존 유료 계정도 남은 무료 크레딧 확인 없이 큰 VM을 만들지 않습니다. 예산 알림만으로 과금이 차단된다고 보지 않습니다.

실제 VM을 만들기 전, 해당 리전의 자원 가용성, CPU 아키텍처, RAM, 저장소, 네트워크와 공인 IP 비용을 합쳐 검토합니다. VM 생성은 새 관리 접근과 공개 네트워크를 설정하므로 생성 직전 구체적인 구성으로 확인합니다. 기존 Oracle 생성 승인을 다른 사업자의 유료 자원 승인으로 확대하지 않습니다.

현재 Linux 설치 경로는 Ubuntu ARM64를 대상으로 준비되어 있습니다. x86 VM을 선택하면 Node 런타임·ReDroid 이미지·앱 ABI를 검증하고 설치 경로를 수정해야 합니다. 실제 서비스의 로그인과 답장 수신이 확인되기 전에는 여섯 에이전트가 모두 이전됐다고 표시하지 않습니다.

Cloudflare로 일부 기능을 먼저 옮기는 경우에는 서버에서 실제 실행되는 API 서비스와 PC가 필요한 앱 서비스를 구분합니다. 모바일에서 지시를 저장한 것과 에이전트가 실제로 실행한 것을 구분하고, 앱의 승인 질문을 읽지 못했는데 승인 동기화가 됐다고 표시하지 않습니다.

최종 인수 조건은 기존 PC와 터널을 멈춘 상태에서 모바일 로그인, 실제 서비스로 명령과 답장, 승인과 결정 기록, 프로젝트별 기록, 최종 제작물 다운로드 및 새 호스트 재시작 복구가 동작하는 것입니다. 전환 전까지 기존 실행기를 유지합니다.

## 공식 근거

- Oracle: https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm
- AWS EC2: https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-free-tier-usage.html
- AWS Free/Paid plan: https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html
- AWS 신규 자격: https://aws.amazon.com/free/free-tier-faqs/
- Cloudflare Workers: https://developers.cloudflare.com/workers/platform/limits/
- Cloudflare Containers: https://developers.cloudflare.com/containers/platform/pricing/
- Google Cloud: https://docs.cloud.google.com/free/docs/free-cloud-features
- Azure: https://learn.microsoft.com/en-us/azure/cost-management-billing/manage/create-free-services
- Render: https://render.com/docs/free
- ReDroid 아키텍처: https://github.com/remote-android/redroid-doc
