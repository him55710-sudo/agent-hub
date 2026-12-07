# OCI 무료 VM 재시도

`scripts/cloud/Watch-KirioArm.py`는 기존 도쿄 홈 리전의 A1만 신청합니다.
2 OCPU·12GB와 1 OCPU·8GB를 번갈아 시도하며 50GB 부팅 디스크를 사용합니다.
기존 A1, 계정 전체 블록 저장소 사용량, 홈 리전, 이 PC의 현재 공인 IPv4 /32의 SSH 22번 수신 규칙을 확인합니다.
조건이 다르면 신청을 중단합니다. 다른 리전이나 유료 VM으로 변경하지 않습니다.

## 예약 작업

저장소 루트의 PowerShell에서 실행합니다. 이미 설치한 OCI CLI 환경을 재사용합니다.

```powershell
./scripts/cloud/Install-OciRetry.ps1 -ConfigFile '실제 OCI 세션 config 절대 경로'
Get-ScheduledTaskInfo -TaskName 'Kirio OCI ARM Retry'
```

`Kirio OCI ARM Retry`는 로그인한 현재 Windows 사용자로 5분마다 반복합니다.
반복 종료일은 없습니다. PC가 꺼져 있거나 사용자가 로그아웃하면 이 로컬 재시도 작업은 실행되지 않습니다.
인증 정보는 `%LOCALAPPDATA%/Agent Hub/oci-staging/arm-retry-config.json`의 경로를 사용합니다.
예약 작업은 전용 Python 환경의 `pythonw.exe`로 실행하며 창을 열지 않습니다.

용량 부족이면 다음 신청까지 최소 5분 대기합니다. HTTP 429이면 10분부터 최대 60분까지 대기 시간을 늘리고,
서버의 Retry-After가 더 길면 그 시간을 지킵니다. 작은 무작위 지연을 추가합니다.
네트워크 오류나 HTTP 429로 결과를 모르면 원래 요청 토큰을 보존합니다.
동시에 수동 실행해도 OS 잠금으로 한 작업만 요청합니다. VM 접수 뒤에는 새 VM을 추가 신청하지 않습니다.

`arm-retry-state.json`의 `checked_at`, `phase`, `wait_until`, `last_error`와 `arm-retry.log`를 함께 확인합니다.
`phase=authentication_required`이면 브라우저 로그인이 필요합니다.
새 세션의 config 경로를 설치 명령에 전달하면 다음 실행에서 원래 요청을 이어갑니다.
설정·보안·예산 오류는 자동으로 해제하지 않습니다.

OCI 세션 토큰은 기본 1시간이며 유효한 동안 최대 24시간까지 갱신할 수 있습니다.
이 스크립트가 무기한 인증을 보장하지는 않습니다. 영구 API 키를 자동 발급하지 않습니다.
[OCI 세션 인증](https://docs.oracle.com/en-us/iaas/Content/API/SDKDocs/clitoken.htm)

## VM이 생긴 뒤

`kirio-instance.json`은 Oracle이 확인한 VM과 공인 IP를 기록합니다.
`result=running`은 VM 할당 성공만 뜻합니다. 작업 이전이나 여섯 서비스의 실행 성공을 의미하지 않습니다.
[이전 절차](ALWAYS_ON_HANDOVER.md)에 따라 목적지 설치와 서비스 로그인을 준비한 뒤,
기존 PC 발신 작업자를 정지하고 검증된 상태 묶음을 전송합니다. 같은 Telegram 봇을 양쪽에서 동시에 폴링하지 않습니다.

PC 발신 작업자와 터널을 정지한 채 여섯 실제 서비스의 요청 번호·발신·답변·소요 시간을 대조해야
PC 독립 실행을 통과한 것으로 기록합니다. 24시간·30일 평가는 실제 원격 관측 기록이 쌓인 뒤에만 통과시킵니다.
무료 VM 회수 가능성과 앱별 세션 만료도 별도로 감시해야 합니다.
[현재 Always Free 한도](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)

## 오프라인 회귀 검사

```powershell
& "$env:LOCALAPPDATA/Agent Hub/oci-staging/oci-cli/Scripts/python.exe" scripts/cloud/test_oci_retry.py -v
```

모든 검사는 임시 디렉터리와 모의 OCI 응답을 사용하며 클라우드 리소스를 생성하지 않습니다.
