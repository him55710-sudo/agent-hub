import type { Metadata } from "next";
import LoginForm from "@/components/LoginForm";
import GoogleLogin from "@/components/GoogleLogin";
import { googleLoginReady, hostedMode } from "@/lib/hosted-access";
import "./login.css";
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "autoss · 로그인",
  robots: { index: false, follow: false },
};

export default function LoginPage() {
  const hosted = hostedMode();
  return (
    <main className="autoss-login">
      <a href="/" className="login-wordmark"><img src="/brand/autoss.webp" alt="" width="32" height="32"/>autoss</a>
      <section className="login-content">
        <img className="login-symbol" src="/brand/autoss.webp" alt="" width="64" height="64"/>
        <h1>당신의 AI 팀이<br/>기다리고 있어요.</h1>
        <p className="login-intro">대화부터 프로젝트의 완성까지,<br/>autoss에서 함께하세요.</p>
        {hosted ? <GoogleLogin ready={googleLoginReady()} /> : <LoginForm />}
        <p className="login-private">{hosted ? "초대받은 Google 계정으로 안전하게 로그인하세요." : "워크스페이스 접속 코드를 입력하세요."}</p>
      </section>
      <footer>autoss · 나의 AI 워크스페이스</footer>
    </main>
  );
}
