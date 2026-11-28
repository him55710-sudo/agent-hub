import { redirect } from "next/navigation";
import { hostedStorageReady, hostedUser, readHostedSnapshot } from "@/lib/hosted-store";
import GoogleLogin from "./GoogleLogin";
import PairDevice from "./PairDevice";

export default async function HostedWorkspace() {
  const email = await hostedUser();
  if (!email) redirect("/login");
  const ready = hostedStorageReady();
  let result: Awaited<ReturnType<typeof readHostedSnapshot>>;
  let issue = false;
  if (ready) {
    try { result = await readHostedSnapshot(email); }
    catch { issue = true; }
  }
  return (
    <main className="mx-auto min-h-screen max-w-5xl space-y-5 p-5 text-slate-100 sm:p-10">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-semibold">AUTOSS · Kirio</h1>
          <p className="mt-1 text-sm text-slate-400">{email}</p>
        </div>
        <GoogleLogin ready loggedIn />
      </header>
      <section className="space-y-3" aria-labelledby="activity">
        <h2 id="activity" className="text-lg font-medium">에이전트 활동</h2>
        {!ready && <p className="text-sm text-slate-300">장치 활동 저장을 설정하는 중입니다.</p>}
        {issue && <p role="alert" className="text-sm text-rose-300">장치 보고서를 읽지 못했습니다. 잠시 후 다시 확인해 주세요.</p>}
        {ready && !issue && !result && <p className="text-sm text-slate-300">연결한 장치의 첫 활동 보고서를 기다리고 있습니다.</p>}
        {result && <>
          <p className="text-sm text-slate-400">최근 동기화 {new Date(result.snapshot.at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })} · 한국 시간</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {result.snapshot.roles.map(item => (
              <details className="rounded-xl border border-slate-800 bg-slate-900/50 p-4" key={item.role}>
                <summary className="font-medium">{item.role} · 확인할 작업 {item.needsAttention}건
                  {!!item.openReplies?.count && ` · 확인된 발송의 회신 대기 ${item.openReplies.count}건`}
                </summary>
                <p className="my-2 text-sm text-slate-400">비교 표본 {item.samples}건 · 대기 기준 {item.waitMinutes}분</p>
                {item.openReplies?.deferTightening && <p className="my-2 text-sm text-amber-300">회신을 반영한 뒤 공통 대기 기준 단축을 다시 평가합니다.</p>}
                {item.periods?.some(period=>period.p90!==null || period.waitMinutes!==null || !!period.confirmedWaiting) && <table className="my-3 w-full text-left text-sm">
                  <thead><tr><th>요청 시간대</th><th>90% 회신</th><th>대기 기준</th>{item.periods[0].confirmedWaiting !== undefined && <th>회신 대기</th>}</tr></thead>
                  <tbody>{item.periods.map(period=>(
                    <tr className="border-t border-slate-800" key={period.startHour}>
                      <td>{period.startHour}~{period.startHour+6}시</td>
                      <td>{period.p90===null ? "표본 부족" : period.p90+"분 ("+period.count+"건)"}</td>
                      <td>{period.waitMinutes ?? item.waitMinutes}분</td>
                      {period.confirmedWaiting !== undefined && <td>{period.confirmedWaiting}건</td>}
                    </tr>
                  ))}</tbody>
                </table>}
                <table className="mt-2 w-full text-left text-sm">
                  <thead><tr><th>한국 시간</th><th>요청</th><th>회신</th></tr></thead>
                  <tbody>{item.hourly.map((bin, hour) => (
                    <tr className="border-t border-slate-800" key={hour}><td>{hour}시</td><td>{bin.requests}</td><td>{bin.replies}</td></tr>
                  ))}</tbody>
                </table>
              </details>
            ))}
          </div>
        </>}
      </section>
      {ready && <PairDevice />}
    </main>
  );
}
