import StudioInfoPage from "@/components/StudioInfoPage";
export const dynamic = "force-dynamic";
export const metadata = { title: "AUTOSS · 이용 안내" };
export default function TermsPage() {
  return <StudioInfoPage title="서비스 이용 안내">
    <section><h2>제공하는 기능</h2><p>AUTOSS Studio는 사용자가 연결한 에이전트에게 역할과 목표를 전달하고 독립 작업, 동료 검토, 최종 정리와 회신을 기록하는 작업실입니다. 각 서비스의 계정·구독·사용량은 사용자가 준비합니다.</p></section>
    <section><h2>작업을 계속하기 위한 조건</h2><p>웹을 닫아도 공개 작업실과 저장된 기록은 유지됩니다. 실제 앱이나 로컬 모델의 실행기, PC 또는 서버, 인터넷과 서비스 로그인은 유지되어야 합니다. PC를 끄거나 잠금·절전·앱 오류로 화면 제어가 막히면 앱 작업이 지연될 수 있습니다. 사용량 제한이나 서비스 장애가 발생하면 상태를 확인하고 복구해야 합니다.</p></section>
    <section><h2>제출 전 확인</h2><p>AI 결과의 사실관계, 참가 자격, AI 사용 규정, 저작권, 제출물과 마감은 공식 공고와 대조해 주세요. 결과를 검토하고 제출 여부를 직접 결정합니다. Studio의 목표 실행은 외부 결제·게시·출품 자체를 승인하는 기능이 아닙니다.</p></section>
    <section><h2>안전한 사용</h2><p>본인이 사용할 권한이 있는 계정과 자료만 연결하세요. 비밀번호, 결제 정보와 불필요한 개인정보는 목표에 넣지 마세요. 연결 코드는 다른 사람과 공유하지 말고, PC를 교체하거나 사용을 그만두면 연결을 해제하세요.</p></section>
    <section><h2>기록 관리</h2><p>작업실 관리에서 기록을 내려받고 삭제할 수 있습니다. 일시정지는 새 작업 진행을 멈추지만 이미 서비스에 전달된 요청을 취소하지는 않습니다. 서비스별 결과와 외부 제출물은 해당 서비스에서 별도로 관리하세요.</p></section>
  </StudioInfoPage>;
}
