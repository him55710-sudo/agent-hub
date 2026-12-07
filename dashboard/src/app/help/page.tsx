import StudioInfoPage from "@/components/StudioInfoPage";
export const dynamic = "force-dynamic";
export const metadata = { title: "AUTOSS · 연결 문제 해결" };
export default function HelpPage() {
  return <StudioInfoPage title="막힌 부분부터 해결하세요.">
    <section><h2>Google 로그인 후 돌아오지 않아요</h2><p>현재 사이트의 <a href="/login">로그인 화면</a>에서 다시 시작하세요. 오래 열어 둔 로그인 화면은 확인 시간이 지날 수 있습니다. 조직 계정에서 앱이 차단된다면 본인 계정의 관리자 설정을 확인해야 합니다.</p></section>
    <section><h2>연결 코드를 발급했는데 연결 대기예요</h2><p>코드 발급만으로 실행기가 시작되지는 않습니다. Windows 백그라운드 실행기 묶음을 내려받고 연결 명령을 실행하세요. 입력 요청에 코드를 붙여넣으면 내 계정에 암호화해 보관하고 Windows 로그인 후 다시 시작합니다. <a href="/studio/setup">처음 연결하기 ↗</a></p></section>
    <section><h2>실행기는 연결됐는데 서비스 연결이 필요하대요</h2><p>이 PC의 Hub를 열고 해당 서비스의 실제 대화를 연결하세요. Android 앱은 BlueStacks·ADB, Dot·Instinct는 로그인한 브라우저 대화, Poke는 자기 키와 회신 채널이 필요합니다. Ollama라면 목록에 등록한 모델이 PC에 설치되어 있는지 확인하세요.</p></section>
    <section><h2>작업이 멈추거나 회신이 오지 않아요</h2><p>PC 절전·잠금, 인터넷, 서비스 로그인과 사용량을 확인하세요. 기록의 실행 단계와 실제 회신을 펼쳐 보세요. 각 단계는 30분 동안 기다리며 도착한 회신이 부족하면 확인 필요 상태가 됩니다. 문제를 해결한 뒤 이어가거나 목표를 수정해 새로 시작할 수 있습니다. 실제 보류 회신이 있으면 그 내용을 먼저 해결하세요.</p></section>
    <section><h2>PC를 바꾸거나 코드를 잃어버렸어요</h2><p>기존 에이전트의 연결을 해제하고 새 코드를 발급하세요. 같은 코드를 여러 실행기에 나눠 쓰지 마세요. 기존 PC에서는 실행기 관리의 Disconnect로 자동 시작도 해제할 수 있습니다.</p></section>
    <section><h2>기록이 많아 저장할 수 없어요</h2><p>작업실 관리에서 전체 기록을 내려받은 다음 완료한 목표를 삭제하세요. 진행 중인 목표는 먼저 일시정지해야 삭제할 수 있습니다.</p></section>
  </StudioInfoPage>;
}
