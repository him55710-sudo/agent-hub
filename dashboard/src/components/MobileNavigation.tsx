"use client";

import { useEffect, useRef } from "react";

export default function MobileNavigation({ title, projects, cloudAvailable }: {
  title: string; cloudAvailable?: boolean;
  projects: { id: string; title: string }[];
}) {
  const drawer = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const close = () => drawer.current?.close();
    window.addEventListener("hashchange", close);
    return () => window.removeEventListener("hashchange", close);
  }, []);
  return (
    <header className="mobile-header">
      <button aria-label="메뉴 열기" onClick={() => drawer.current?.showModal()}>
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M4 7h16M4 12h11M4 17h16"/></svg>
      </button>
      <a href="#command" className="mobile-title">{title === "명령 실행" ? "autoss" : title}</a>
      <a href={title === "에이전트 직접 협업" ? "#direct" : "#room"} className="mobile-new" aria-label="새 대화">
        <svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M13 5H5v14h14v-8M12 12l8-8M15 4h5v5"/></svg>
      </a>
      <dialog ref={drawer} className="mobile-drawer" aria-label="워크스페이스 메뉴" onClick={e => { if (e.target === drawer.current) drawer.current.close(); }}>
        <div className="mobile-drawer-inner">
          <div className="mobile-drawer-top"><a href="#command" onClick={() => drawer.current?.close()}><img src="/brand/autoss.webp" alt="" width="28" height="28"/>autoss</a><button aria-label="메뉴 닫기" onClick={() => drawer.current?.close()}>×</button></div>
          <nav aria-label="모바일 메뉴" onClick={() => drawer.current?.close()}>
            <a href="#room">＋ 새 대화</a>
            <a href="#command">팀에게 요청</a>
            {cloudAvailable && <a href="#cloud">서버 대화 · Poke</a>}
            <a href="#direct">에이전트 직접 협업</a>
            <a href="#folders">프로젝트</a>
            <a href="#checklist">프로젝트 체크리스트</a>
            <a href="#screens">에이전트</a>
            <a href="#questions">확인 요청</a>
            <a href="#outputs">제작물</a>
            <a href="#calendar">캘린더</a>
            <a href="#archive/records">활동 기록</a>
          </nav>
          {!!projects.length && <div className="mobile-projects"><p>프로젝트</p>{projects.map(project => <a href={"#folder/" + project.id} key={project.id} onClick={() => drawer.current?.close()}>{project.title}</a>)}</div>}
          <a href="#services" className="mobile-settings" onClick={() => drawer.current?.close()}>서비스 설정</a>
        </div>
      </dialog>
    </header>
  );
}
