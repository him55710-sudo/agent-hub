import Link from "next/link";
import { notFound } from "next/navigation";
import { getConfig } from "@/lib/env";

export const dynamic = "force-dynamic";

export default function LocalGuide() {
  if (!getConfig().localDir) notFound();

  return (
    <main className="mx-auto max-w-2xl px-5 py-10 sm:px-8">
      <Link href="/" className="focus-ring rounded text-sm font-medium text-sky-300 hover:text-sky-200">
        ← 대시보드
      </Link>
      <h1 className="mt-6 text-3xl font-semibold tracking-tight text-slate-50">Agent Hub 사용 안내</h1>
      <p className="mt-3 text-sm leading-relaxed text-slate-300">
        바탕화면의 <strong>Agent Hub</strong>를 더블클릭해 엽니다. 메모와 승인 결정은 이 PC에 저장합니다. Codex 실행과 Notion 동기화에는 인터넷 연결이 필요합니다.
      </p>

      <section className="panel mt-6 gap-2 p-5 text-sm leading-relaxed text-slate-300">
        <h2 className="text-base font-semibold text-slate-50">메모와 승인 요청</h2>
        <p>관련 역할과 유형을 고르고 내용을 적은 뒤 <strong>저장</strong>을 누릅니다. <strong>승인 요청</strong>은 오른쪽 승인 큐에서 검토하고 승인 또는 반려를 기록합니다.</p>
        <p><strong>Codex 위임</strong>을 고르고 역할과 작업 내용을 입력한 다음 <strong>작업 맡기기</strong>를 누릅니다. 전체를 고르면 6개 역할을 한 번씩 순서대로 실행합니다. 실행 상태와 실제 답변이 자동으로 기록됩니다.</p>
        <p>현재 PC의 ChatGPT 로그인을 사용합니다. 실행 전에 포함 사용량을 확인하고, 추가 크레딧이 감지되거나 한도에 가까우면 대기 작업을 보류합니다. 결과는 검토·초안으로 기록되며 외부 전송이나 파일 변경은 사용자가 직접 결정합니다.</p>
      </section>

      <section className="panel mt-4 gap-2 p-5 text-sm leading-relaxed text-slate-300">
        <h2 className="text-base font-semibold text-slate-50">팀 메시지와 작업 현황</h2>
        <p><Link href="/team" className="text-sky-300">팀 메시지·현황</Link>에서 Notion 대화와 작업 DB, 가져온 팀 메일을 봅니다. <strong>Notion 연결</strong>에서 접근을 한 번 승인하면 페이지를 보는 동안 주기적으로 업데이트됩니다.</p>
      </section>

      <section className="panel mt-4 gap-2 p-5 text-sm leading-relaxed text-slate-300">
        <h2 className="text-base font-semibold text-slate-50">백업과 복구</h2>
        <p>중요한 기록을 남긴 뒤 <a href="/api/roundtable/backup" download className="focus-ring rounded font-medium text-sky-300">기록 백업</a>을 눌러 전체 기록을 JSON 파일로 내려받으세요.</p>
        <p>원본과 직전 저장본은 <code className="break-all text-slate-200">%LOCALAPPDATA%\Agent Hub\data</code>에 있습니다. 복구 방법과 프로그램 관리 명령은 설치 폴더의 <strong>WINDOWS.md</strong>에서 확인할 수 있습니다.</p>
      </section>
    </main>
  );
}
