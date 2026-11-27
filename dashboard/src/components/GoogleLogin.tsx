"use client";
import { signIn, signOut } from "next-auth/react";
import { useState } from "react";

export default function GoogleLogin({ ready, loggedIn = false }: { ready: boolean; loggedIn?: boolean }) {
  const [failed, setFailed] = useState(false);
  if (!ready) return <p className="text-sm text-slate-300">이 배포에서 Google 로그인을 설정하는 중입니다.</p>;
  return (
    <div className="space-y-2">
      <button className="rounded-xl border border-slate-600 bg-slate-800 px-4 py-2 text-sm text-white"
        onClick={() => void (loggedIn ? signOut({ callbackUrl: "/login" }) : signIn("google", { callbackUrl: "/" })).catch(() => setFailed(true))}>
        {loggedIn ? "로그아웃" : "Google로 로그인"}
      </button>
      {failed && <p role="alert" className="text-sm text-rose-300">로그인 연결을 다시 확인해 주세요.</p>}
    </div>
  );
}
