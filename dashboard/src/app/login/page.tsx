import type { Metadata } from "next";
import LoginForm from "@/components/LoginForm";
import GoogleLogin from "@/components/GoogleLogin";
import { googleLoginReady, hostedMode } from "@/lib/hosted-access";
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "agent-hub 관제 · 접속",
  robots: { index: false, follow: false },
};

export default function LoginPage() {
  const hosted = hostedMode();
  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900/70 p-6 shadow-2xl backdrop-blur">
        <div className="mb-5 flex items-center gap-2.5">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-sky-500 to-violet-600 text-sm font-black text-white">
            AH
          </div>
          <div>
            <h1 className="text-[15px] font-semibold text-slate-100">agent-hub 관제</h1>
            <p className="text-[11px] text-slate-400">{hosted ? "초대받은 Google 계정으로 접속" : "오너 전용 · 접속 코드가 필요합니다"}</p>
          </div>
        </div>
        {hosted ? <GoogleLogin ready={googleLoginReady()} /> : <LoginForm />}
        {!hosted && (
        <p className="mt-4 text-[10.5px] leading-relaxed text-slate-600">
          접속 코드는 배포 환경 변수 <span className="font-mono text-slate-500">DASHBOARD_PASSCODE</span>{" "}
          값입니다. 코드를 모르면 로컬에서 실행 중인 오너 PC 에서 확인하세요.
        </p>)}
      </div>
    </main>
  );
}
