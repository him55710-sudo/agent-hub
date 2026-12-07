"use client";
import { signIn, signOut } from "next-auth/react";
import { useState } from "react";

export default function GoogleLogin({ ready, loggedIn = false, signup = false }: { ready: boolean; loggedIn?: boolean; signup?: boolean }) {
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!ready) return <p role="status">Google 로그인을 준비하고 있습니다. 잠시 후 다시 접속해 주세요.</p>;
  return (
    <div className="space-y-2">
      <button className="google-login-button" disabled={busy}
        onClick={() => { setBusy(true); setFailed(false); void (loggedIn ? signOut({ callbackUrl: "/login" }) : signIn("google", { callbackUrl: signup ? "/studio" : "/" })).catch(() => {setFailed(true);setBusy(false);}); }}>
        {!loggedIn && <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M21.6 12.2c0-.7-.1-1.4-.2-2.1H12v4h5.4a4.6 4.6 0 0 1-2 3v2.5h3.3c1.9-1.8 2.9-4.3 2.9-7.4Z"/><path fill="#34A853" d="M12 22c2.7 0 5-.9 6.7-2.4l-3.3-2.5c-.9.6-2 1-3.4 1-2.6 0-4.9-1.8-5.7-4.1H2.9v2.6A10 10 0 0 0 12 22Z"/><path fill="#FBBC05" d="M6.3 14a6 6 0 0 1 0-4V7.4H2.9a10 10 0 0 0 0 9.2L6.3 14Z"/><path fill="#EA4335" d="M12 5.9c1.5 0 2.8.5 3.8 1.5l2.9-2.8A9.6 9.6 0 0 0 12 2a10 10 0 0 0-9.1 5.4L6.3 10c.8-2.4 3.1-4.1 5.7-4.1Z"/></svg>}
        {busy ? "연결 중…" : loggedIn ? "로그아웃" : signup ? "Google로 가입·로그인" : "Google로 계속하기"}
      </button>
      {failed && <p role="alert" className="google-login-error">로그인을 시작하지 못했습니다. 다시 시도해 주세요.</p>}
    </div>
  );
}
