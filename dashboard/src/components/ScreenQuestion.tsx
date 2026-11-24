"use client";
import { useRef, useState } from "react";
import { participants } from "@/lib/discussion";
import type { Folder } from "@/lib/project-library";

async function selectedWindowFrame(): Promise<Blob> {
  if (!navigator.mediaDevices?.getDisplayMedia) throw Error("Chrome 또는 Edge에서 autoss를 열어 창을 선택하거나 스크린샷 파일을 선택해 주세요.");
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: "window" }, audio: false });
  const video = document.createElement("video");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    video.muted = true;
    video.srcObject = stream;
    const ready = new Promise<void>((resolve, reject) => {
      timer = setTimeout(() => reject(Error("선택한 창의 화면을 받지 못했습니다. 창을 열고 다시 시도해 주세요.")), 7500);
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(Error("선택한 창을 읽을 수 없습니다."));
    });
    await Promise.all([video.play(), ready]);
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 3000 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("선택한 창을 읽을 수 없습니다.");
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((res, rej) => canvas.toBlob(b => b ? res(b) : rej(Error("화면을 읽을 수 없습니다.")), "image/png"));
  } finally {
    clearTimeout(timer);
    stream.getTracks().forEach(track => track.stop());
    video.srcObject = null;
  }
}

export default function ScreenQuestion({ folders, role, project, onSaved }: {
  folders: Folder[]; role?: string; project?: string; onSaved: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [agent, setAgent] = useState(role || "");
  const [folder, setFolder] = useState(project || "");
  const [question, setQuestion] = useState("");
  const [method, setMethod] = useState("직접 입력");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [issue, setIssue] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const requestId = useRef("");
  async function recognize(source: "file" | "window" | "device", file?: File) {
    setIssue(""); setNotice("");
    if (file && file.size > 12 * 1024 * 1024) {
      setIssue("12MB 이하의 스크린샷을 선택해 주세요."); return;
    }
    setBusy(source === "window" ? "읽을 앱 창이나 브라우저 탭을 선택하세요…" : "화면의 글자를 읽는 중…");
    try {
      const body = source === "window" ? await selectedWindowFrame() : file;
      setBusy("이 PC에서 글자를 읽는 중…");
      const r = await fetch("/api/screen-text" + (source === "device" ? "?source=device" : ""), {
        method: "POST", body,
      });
      const data = await r.json();
      if (!r.ok) throw Error(data.error);
      setQuestion(q => q.trim() ? q.trimEnd() + "\n" + data.text : data.text);
      setMethod(source === "window" ? "선택한 창에서 확인" : file ? "스크린샷에서 확인" : "연결된 기기에서 확인");
      setNotice("인식한 글자를 가져왔습니다. 보관할 질문만 남겨 주세요.");
    } catch (e) {
      if ((e as Error).name === "NotAllowedError") setNotice("창 선택이 취소되었거나 화면 공유 권한이 꺼져 있습니다.");
      else setIssue((e as Error).message);
    }
    finally { setBusy(""); }
  }
  async function save() {
    setBusy("보관 중…"); setNotice(""); setIssue("");
    try {
      requestId.current ||= crypto.randomUUID();
      const r = await fetch("/api/agent-questions", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "capture", id: requestId.current, role: agent,
          project: folder || undefined, method, question: question.trim() }),
      });
      const data = await r.json();
      if (!r.ok) throw Error(data.error);
      setOpen(false); setQuestion(""); setMethod("직접 입력"); requestId.current = "";
      setNotice(agent + "의 질문을 수신함에 보관했습니다.");
      await onSaved();
    } catch (e) { setIssue((e as Error).message); }
    finally { setBusy(""); }
  }
  return <div className="screen-entry">
    <button type="button" className="ink-button" aria-expanded={open} disabled={!!busy}
      onClick={() => { setOpen(!open); setNotice(""); setIssue(""); }}>
      {open ? "입력 닫기" : "휴대폰 질문 가져오기"}
    </button>
    {open && <form className="screen-form" onSubmit={e => { e.preventDefault(); void save(); }}>
      <h3>휴대폰 질문 가져오기</h3>
      <p>앱 대화가 보이는 창이나 스크린샷에서 질문을 가져오세요. 글자 인식은 이 PC에서 이루어집니다.</p>
      <div className="capture-actions">
        <input hidden ref={input} type="file" accept="image/png,image/jpeg" onChange={e => {
          const file = e.target.files?.[0]; e.target.value = ""; if (file) void recognize("file", file);
        }} />
        <button type="button" disabled={!!busy} onClick={() => void recognize("window")}>앱 창에서 한 장 읽기</button>
        <button type="button" disabled={!!busy} onClick={() => input.current?.click()}>스크린샷 선택</button>
      </div>
      <details><summary>무선으로 앱 화면 띄우기</summary>
        <p>같은 Wi-Fi의 아이폰·아이패드에서 AirDroid Cast로 수신 탭의 QR 코드를 스캔하고 방송을 시작하세요. 대화를 연 뒤 autoss에서 ‘앱 창에서 한 장 읽기’를 눌러 수신 탭을 선택하세요.</p>
        <a href="https://webcast.airdroid.com/" target="_blank" rel="noreferrer">무선 수신 탭 열기 ↗</a>
        <p>BlueStacks를 쓰고 있다면 기존 계정으로 Cue 또는 Vooy 대화를 연 뒤 에뮬레이터 창을 선택하세요.</p>
      </details>
      <details><summary>USB 기기 연결 방법</summary>
        <p>아이폰·아이패드에서 서명된 WebDriverAgent를 실행하고 노트북의 127.0.0.1:8100을 기기로 연결하세요. 대화를 열면 현재 화면을 한 장 읽을 수 있습니다.</p>
        <button type="button" disabled={!!busy} onClick={() => void recognize("device")}>USB 기기 화면 읽기</button>{" "}
        <a href="https://appium.github.io/appium-xcuitest-driver/latest/guides/non-macos-hosts/" target="_blank" rel="noreferrer">Appium의 Windows 연결 안내 ↗</a>
      </details>
      <div className="capture-fields">
        <label>에이전트<select value={agent} required disabled={!!role || !!busy} onChange={e => setAgent(e.target.value)}>
          <option value="">선택해 주세요</option>{participants.map(p => <option key={p}>{p}</option>)}
        </select></label>
        <label>프로젝트<select value={folder} disabled={!!project || !!busy} onChange={e => setFolder(e.target.value)}>
          <option value="">프로젝트 미지정</option>{folders.map(f => <option key={f.id} value={f.id}>{f.title}</option>)}
        </select></label>
      </div>
      <label>보관할 질문<textarea rows={4} value={question} disabled={!!busy}
        placeholder="질문 문구 또는 스크린샷을 붙여넣으세요." onPaste={e => {
          const image = Array.from(e.clipboardData.files).find(f => f.type.startsWith("image/"));
          if (image) { e.preventDefault(); void recognize("file", image); }
        }} onChange={e => setQuestion(e.target.value)} /></label>
      <footer><small>{question.trim().length.toLocaleString()} / 4,000자</small>
        <button className="ink-button" disabled={!!busy || !agent || !question.trim() || question.trim().length > 4000}>질문 보관</button>
      </footer>
    </form>}
    {(notice || busy) && <p role="status">{busy || notice}</p>}
    {issue && <p role="alert">{issue}</p>}
  </div>;
}
