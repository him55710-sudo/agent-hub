import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { studioEnabled } from "@/lib/hosted-access";
import "@/app/studio/studio.css";

export default function StudioInfoPage({ title, children }: { title: string; children: ReactNode }) {
  if (!studioEnabled()) notFound();
  const support = process.env.AUTOSS_SUPPORT_EMAIL?.trim();
  return <main className="studio-shell">
    <header className="studio-top"><a href="/welcome"><img src="/brand/autoss.webp" alt="" width="32" height="32" />AUTOSS Studio</a><a href="/studio">내 작업실 ↗</a></header>
    <section className="studio-hero"><h1>{title}</h1><p>최종 업데이트 · 2026년 11월 30일</p></section>
    <article className="studio-card studio-info">{children}<section><h2>문의</h2><p>{support && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(support) ? <a href={"mailto:"+support}>{support}</a> : "Google 로그인 동의 화면에 표시된 사용자 지원 이메일로 문의해 주세요."}</p></section></article>
    <footer className="studio-welcome-footer"><a href="/help">도움말</a><a href="/privacy">개인정보 안내</a><a href="/terms">이용 안내</a></footer>
  </main>;
}
