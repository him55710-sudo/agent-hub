import { callConnectedApp } from "./codex-apps";
import { emailAddress, TEAM_GMAIL } from "./team-channels";
type Attachment = {
  filename: string;
  attachment_id?: string;
  size_bytes: number;
  read_attachment_supported: boolean;
};
type Mail = {
  id: string;
  thread_id: string;
  email_ts: string;
  subject: string;
  from_: string;
  labels: string[];
  attachments: Attachment[];
};
export type SubmissionCandidate = {
  messageId: string;
  threadId: string;
  at: string;
  subject: string;
  name: string;
  size: number;
};
export async function sentFiles(title: string): Promise<SubmissionCandidate[]> {
  if (!TEAM_GMAIL) throw Error("이 장치의 팀 Gmail 계정을 설정하세요.");
  const terms = title.match(/[\p{L}\p{N}]+/gu)?.slice(0, 12) || [];
  if (!terms.length) throw Error("보낸 메일의 제목을 입력하세요.");
  const query = [
    "in:sent",
    "has:attachment",
    "from:" + TEAM_GMAIL,
    ...terms.map((t) => "subject:" + t),
  ].join(" ");
  const r = await callConnectedApp<{ emails: Mail[] }>("gmail.search_emails", {
    query,
    max_results: 30,
  });
  return r.emails
    .filter(
      (m) => emailAddress(m.from_) === TEAM_GMAIL && m.labels.includes("SENT"),
    )
    .flatMap((m) =>
      (m.attachments || [])
        .filter(
          (a) =>
            a.read_attachment_supported &&
            a.size_bytes > 0 &&
            a.size_bytes <= 50 * 1024 * 1024,
        )
        .map((a) => ({
          messageId: m.id,
          threadId: m.thread_id,
          at: m.email_ts,
          subject: m.subject,
          name: a.filename,
          size: a.size_bytes,
        })),
    );
}
export async function getSentFile(file: SubmissionCandidate) {
  const result = await callConnectedApp<{
    file_uri?: { download_url?: string };
  }>("gmail.read_attachment", {
    message_id: file.messageId,
    filename: file.name,
  });
  const url = new URL(result.file_uri?.download_url || "");
  if (
    url.protocol !== "https:" ||
    !url.hostname.endsWith(".oaiusercontent.com") ||
    url.username ||
    url.password
  )
    throw Error("Gmail 파일을 열 수 없습니다.");
  const res = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(45000),
    cache: "no-store",
  });
  if (!res.ok || Number(res.headers.get("content-length")) > 50 * 1024 * 1024)
    throw Error("Gmail 원본 다운로드 실패");
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length !== file.size)
    throw Error("Gmail 파일 크기가 일치하지 않습니다.");
  return bytes;
}
