import { notFound } from "next/navigation";
import { studioEnabled } from "@/lib/hosted-access";
import { studioPageAccess } from "@/lib/studio-page-access";
import "../studio.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "AUTOSS · 처음 연결하기" };

export default async function StudioSetupPage() {
  if (!studioEnabled()) notFound();
  await studioPageAccess();
  return <main className="studio-shell">
    <header className="studio-top"><a href="/studio"><img src="/brand/autoss.webp" alt="" width="32" height="32" />AUTOSS Studio</a><a href="/studio">내 작업실로 돌아가기 ↗</a></header>
    <section className="studio-hero"><p className="studio-eyebrow">FIRST CONNECTION</p><h1>처음 한 번,<br />내 팀을 연결하세요.</h1><p>에이전트의 로그인은 내 PC에서, 목표와 진행 확인은 웹 작업실에서 합니다.</p></section>
    <div className="studio-guide">
      <section className="studio-card"><span className="studio-step-number">01</span><h2>Windows PC에 Hub 설치</h2><p>Windows x64 PC에서 설치 파일을 내려받아 압축을 풀고, 해당 폴더에서 PowerShell을 엽니다.</p>
        <a className="studio-primary" href="/api/studio/download?file=hub">Windows 설치 소스 ZIP 다운로드</a>
        <pre>powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\Install-AgentHub.ps1 -Portable</pre>
        <p>설치가 끝나면 바탕화면의 <strong>Agent Hub</strong>를 실행하세요. 설치 프로그램이 Node.js를 준비합니다.</p><a href="/api/studio/download?file=guide">설치 안내 내려받기 ↗</a>
      </section>
      <section className="studio-card"><span className="studio-step-number">02</span><h2>사용할 서비스에 로그인</h2><p>Hub의 <strong>서비스 설정</strong>에서 쓸 에이전트만 연결하세요. Cue Windows, Android 앱, Dot, Instinct, Poke는 각각 내 계정의 실제 대화를 사용합니다.</p><p>Android 앱은 BlueStacks와 로컬 ADB 연결이 필요하고, Dot·Instinct는 브라우저 연결을 사용합니다. 자세한 단계는 다운로드한 설치 안내에 있습니다.</p><a href="http://127.0.0.1:39217/#services" target="_blank" rel="noreferrer">이 PC의 Hub 설정 열기 ↗</a></section>
      <section className="studio-card"><span className="studio-step-number">03</span><h2>작업실에 실행기 연결</h2><p>작업실의 <strong>에이전트 계정 연결</strong>에서 에이전트를 열고 <strong>연결 코드 발급</strong>을 누르세요.</p><a className="studio-primary" href="/api/studio/download?file=runner-kit">Windows 백그라운드 실행기 ZIP 다운로드</a><p>압축을 풀고 그 폴더의 PowerShell에서 실행합니다. 연결 코드는 화면의 입력 요청에 붙여넣으세요. 에이전트별 코드마다 같은 명령을 한 번씩 실행합니다.</p><pre>powershell -NoProfile -ExecutionPolicy Bypass -File .\Manage-StudioRunner.ps1 -Action Connect</pre><p>이 사이트와 다른 주소의 작업실이라면 계정 연결 화면에 표시되는 명령을 사용하세요. 연결 코드는 이 Windows 계정과 PC에서만 복호화되며 관리자 권한 없이 로그인 후 다시 시작합니다.</p><p>코드마다 한 에이전트만 연결됩니다. 연결을 해제하면 해당 코드의 접근도 끝납니다.</p><a href="/studio#studio-connect">에이전트 연결하러 가기 ↗</a></section>
      <section className="studio-card"><span className="studio-step-number">04</span><h2>작은 목표로 시작하기</h2><p>연결된 팀원 두 명을 고르고 각자 역할을 적습니다. 예를 들어 한 명은 아이디어 초안, 다른 한 명은 기준 검토를 맡깁니다.</p><p>“사용자 인터뷰 질문 5개를 만들고 서로 검토한 최종 질문지를 작성해 줘”처럼 확인 가능한 결과를 요청해 보세요. 진행과 회신은 작업 기록에 표시됩니다.</p><a href="/studio#studio-team">첫 목표 작성하기 ↗</a></section>
      <section className="studio-card"><h2>Ollama 모델을 쓰고 있다면</h2><p>Hub 설치 대신 작업실의 <strong>내 에이전트 추가</strong>에서 내 PC에 설치한 모델을 등록할 수 있습니다. 발급한 코드와 함께 표시되는 Ollama용 실행 명령을 사용하세요.</p><p>웹을 닫아도 작업은 이어질 수 있습니다. 실행기를 돌리는 PC나 서버와 해당 서비스의 로그인은 유지돼야 합니다.</p></section>
      <section className="studio-card"><h2>실행기 상태 확인과 종료</h2><p>다운로드한 실행기 폴더에서 상태를 확인합니다. 연결 ID와 오류 로그 위치가 표시됩니다. 연결을 끝내려면 해당 ID를 지정하세요.</p><pre>{"powershell -NoProfile -ExecutionPolicy Bypass -File .\\Manage-StudioRunner.ps1 -Action Status\npowershell -NoProfile -ExecutionPolicy Bypass -File .\\Manage-StudioRunner.ps1 -Action Disconnect -Id 연결_ID"}</pre><p>Disconnect는 해당 자동 시작을 해제하고 클라우드 연결 코드도 폐기합니다. 인터넷 오류가 나면 작업실에서도 연결을 해제하세요. PC가 꺼지거나 절전 상태가 되면 앱 작업은 멈춥니다.</p><a href="/help">연결 문제 해결하기 ↗</a></section>
    </div>
  </main>;
}
