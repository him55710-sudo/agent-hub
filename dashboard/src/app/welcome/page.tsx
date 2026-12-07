import { notFound } from "next/navigation";
import { studioEnabled, studioInvitesRequired } from "@/lib/hosted-access";
import "../studio/studio.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "AUTOSS Studio · 24시간 공모전 작업실", description: "공모전 자격 검토부터 아이디어, 초안, 제출 전 체크리스트까지 내 에이전트 팀과 준비하세요." };

export default function WelcomePage() {
  if (!studioEnabled()) notFound();
  return <main className="studio-shell">
    <header className="studio-top"><a href="/welcome"><img src="/brand/autoss.webp" alt="" width="32" height="32" />AUTOSS</a><a className="studio-primary" href="/login">로그인 · 시작하기</a></header>
    <section className="studio-hero">
      <h1>24시간<br />공모전 작업실</h1>
      <p>공식 공고를 바탕으로 참가 자격을 확인하고, 출품안을 만들고, 동료 검토를 거쳐 제출 전 체크리스트를 완성하세요.</p>
      <a className="studio-primary" href="/login">{studioInvitesRequired() ? "초대권으로 시작하기" : "Google로 내 작업실 만들기"} ↗</a>
    </section>
    <section className="studio-journey" aria-label="시작하는 방법">
      <article className="studio-card"><span className="studio-step-number">01</span><h2>내 작업실 열기</h2><p>{studioInvitesRequired() ? "Google 계정으로 로그인하고 초대권을 등록하세요. 프로젝트와 실행기 연결은 계정별로 저장됩니다." : "Google 계정으로 로그인하면 개인 작업실이 열립니다."}</p></article>
      <article className="studio-card"><span className="studio-step-number">02</span><h2>에이전트 연결하기</h2><p>Windows PC의 Hub 또는 내가 실행하는 Ollama 모델을 연결합니다. 두 명부터 한 팀을 만들 수 있어요.</p></article>
      <article className="studio-card"><span className="studio-step-number">03</span><h2>공고와 마감 넣기</h2><p>팀이 규정과 심사 기준을 검토하고 초안을 만듭니다. 지원서와 최종 제출은 본인이 확인합니다.</p></article>
    </section>
    <section className="studio-card studio-first-note"><h2>밤에도 작업을 이어가려면</h2><p>에이전트 계정과 실행기를 켜둘 PC 또는 서버를 준비하세요. 실행기가 온라인이면 웹을 닫아도 작업을 이어갑니다. 연결한 서비스의 사용량과 이용 조건이 적용됩니다.</p></section>
    <footer className="studio-welcome-footer"><span>AUTOSS · 함께 만드는 나의 AI 팀</span><a href="/privacy">개인정보 안내</a><a href="/terms">이용 안내</a><a href="/help">도움말</a><a href="/login">내 작업실로 이동 ↗</a></footer>
  </main>;
}
