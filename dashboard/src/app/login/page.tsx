import type { Metadata } from "next";
import LoginForm from "@/components/LoginForm";
import GoogleLogin from "@/components/GoogleLogin";
import { googleLoginReady, hostedMode, studioEnabled, studioInvitesRequired } from "@/lib/hosted-access";
import "./login.css";
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "autoss · 로그인",
  robots: { index: false, follow: false },
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const loginMessages: Record<string, string> = {
    OAuthSignin: "Google 연결을 시작하지 못했습니다. 잠시 후 다시 시도해 주세요.",
    OAuthCallback: "로그인 확인 시간이 지났거나 브라우저의 로그인 정보가 달라졌습니다. 이 화면에서 다시 시작해 주세요.",
    AccessDenied: "이 계정으로 로그인하지 못했습니다. 본인의 Google 계정으로 다시 시도해 주세요.",
    Configuration: "로그인 설정을 확인하고 있습니다. 잠시 후 다시 시도해 주세요.",
  };
  const loginError = error ? (Object.hasOwn(loginMessages, error) ? loginMessages[error] : "로그인을 완료하지 못했습니다. 아래 버튼으로 다시 시도해 주세요.") : undefined;
  const hosted = hostedMode();
  const studio = studioEnabled();
  return (
    <main className="autoss-login">
      <a href="/" className="login-wordmark"><img src="/brand/autoss.webp" alt="" width="32" height="32"/>autoss</a>
      <section className="login-content">
        <img className="login-symbol" src="/brand/autoss.webp" alt="" width="64" height="64"/>
        <h1>{studio ? <>공모전 작업실을<br/>열어 보세요.</> : <>당신의 AI 팀이<br/>기다리고 있어요.</>}</h1>
        <p className="login-intro">{studio ? "내 에이전트 팀과 공고 검토부터 출품 준비까지 진행하세요." : <>대화부터 프로젝트의 완성까지,<br/>autoss에서 함께하세요.</>}</p>
        {loginError && <p className="google-login-error" role="alert">{loginError}</p>}
        {hosted ? <GoogleLogin ready={googleLoginReady()} signup={studio} /> : <LoginForm />}
        <p className="login-private">{studio ? studioInvitesRequired() ? "처음에는 Google 로그인 후 초대권을 등록하세요." : "처음 로그인하면 개인 워크스페이스가 열립니다." : hosted ? "초대받은 Google 계정으로 안전하게 로그인하세요." : "워크스페이스 접속 코드를 입력하세요."}</p>
      </section>
      <footer>autoss · 나의 AI 워크스페이스{studio && <p><a href="/privacy">개인정보 안내</a> · <a href="/terms">이용 안내</a> · <a href="/help">도움말</a></p>}</footer>
    </main>
  );
}
