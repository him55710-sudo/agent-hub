# Oracle Cloud에서 ReDroid 실행하기

## VM과 설치

Oracle Cloud 홈 리전에서 **Always Free eligible**로 표시되는 `VM.Standard.A1.Flex`에 Ubuntu 24.04 ARM64를 선택합니다. Ubuntu 22.04 ARM64도 지원합니다. 최신 Oracle 문서의 A1 무료 한도는 2 OCPU와 12GB 메모리이며, 무료 블록 스토리지 합계는 200GB입니다. 춘천 리전은 A1 생성 대상에서 제외됩니다. 유휴 Always Free VM은 Oracle이 회수할 수 있습니다. [Oracle Always Free 리소스](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)

OCI 수신 규칙에는 접속할 IP의 SSH 포트 22만 허용합니다. 로컬 레포 루트에서 스크립트를 복사해 실행합니다. `VM_IP`는 VM의 공인 주소입니다.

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

ADB와 scrcpy가 설치된 PC의 다른 터미널에서 Android 화면을 엽니다. Play 스토어에 로그인한 뒤 Pickle·Vooy·Dot을 설치하고 각 계정으로 로그인합니다. 앱별 설치·로그인 지원 여부는 실제 VM 화면에서 확인합니다. [Android Platform Tools](https://developer.android.com/tools/releases/platform-tools) · [scrcpy](https://github.com/Genymobile/scrcpy#get-the-app)

```sh
adb connect 127.0.0.1:15555
scrcpy -s 127.0.0.1:15555
```

## Agent Hub에서 ADB 주소 사용하기

기존 브리지는 로컬 주소를 받습니다. 터널에 연결하는 PC에서 Hub를 실행할 때 `AGENT_HUB_ADB_PATH`에 사용할 `adb.exe`의 절대 경로를 지정하고, **BlueStacks 5 App Player** 연결 항목에 `127.0.0.1:15555`를 입력합니다. 이 항목의 ADB 경로 재정의를 쓰면 ReDroid에도 동일한 브리지를 사용할 수 있습니다.

Hub를 VM에서 별도로 실행할 경우, Hub 프로세스에 `AGENT_HUB_ADB_PATH=/usr/bin/adb`를 지정하고 같은 항목에서 `127.0.0.1:5555`에 연결합니다. PC와 SSH 터널을 닫아도 VM의 Android는 계속 실행됩니다. Hub도 PC 없이 이용하려면 VM에서 Hub 프로세스를 별도로 실행해야 합니다.

부팅에 실패하면 VM에서 `sudo docker logs --tail 100 agenthub-redroid`로 확인합니다.
