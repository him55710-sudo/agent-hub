"use client";

import { signOut } from "next-auth/react";
import { useEffect, useState, type FormEvent } from "react";

const labels = { available: "사용 가능", used: "사용됨", expired: "만료", revoked: "취소됨" };
const clock = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short" });
type Invite = { id: string; expiresAt: number; state: keyof typeof labels };

async function request<T>(body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/studio/invites", {
    method: body ? "POST" : "GET",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: signal ?? AbortSignal.timeout(12_000),
    cache: "no-store",
  });
  if (response.status === 401) window.location.assign("/login");
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "초대권 요청을 확인해 주세요.");
  return data;
}

export default function StudioInvite({ admin }: { admin: boolean }) {
  const [invites, setInvites] = useState<Invite[]>();
  const [issued, setIssued] = useState<{ id: string; code: string }>();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!admin) return;
    const controller = new AbortController();
    void request<{ invites: Invite[] }>(undefined, AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]))
      .then(data => setInvites(data.invites))
      .catch(() => { if (!controller.signal.aborted) setError("초대권 목록을 불러오지 못했습니다."); });
    return () => controller.abort();
  }, [admin]);

  async function act(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try { await fn(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "다시 시도해 주세요."); }
    finally { setBusy(false); }
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void act(async () => {
      await request({ action: "redeem", code: code.trim() });
      window.location.replace("/studio");
    });
  };

  return <main className="studio-shell">
    <header className="studio-top">
      <a href={admin ? "/studio" : "/welcome"}><img src="/brand/autoss.webp" alt="" width="32" height="32" />AUTOSS Studio</a>
      {admin ? <a href="/studio">내 작업실</a> : <button onClick={() => void signOut({ callbackUrl: "/login" })}>로그아웃</button>}
    </header>
    <section className="studio-card studio-invite">
      <h1>{admin ? "초대권 관리" : "초대권 등록"}</h1>
      <p>{admin ? "초대권은 발급 후 7일 동안 한 계정에서 사용할 수 있습니다." : "받은 초대권을 입력하면 이 Google 계정의 공모전 작업실이 열립니다."}</p>
      {error && <p role="alert" className="studio-notice">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {admin ? <>
        <button className="studio-primary" disabled={busy} onClick={() => void act(async () => {
          const result = await request<{ id: string; code: string; expiresAt: number }>({ action: "issue" });
          setIssued(result);
          const entry: Invite = { id: result.id, expiresAt: result.expiresAt, state: "available" };
          setInvites(current => [entry, ...(current ?? [])].slice(0, 50));
        })}>초대권 1장 발급</button>
        {issued && <div className="studio-invite-code">
          <label htmlFor="new-studio-invite">새 초대권 · 지금 복사해 주세요</label>
          <input id="new-studio-invite" readOnly value={issued.code} onFocus={event => event.currentTarget.select()} />
          <button onClick={() => void act(async () => {
            await navigator.clipboard.writeText(`AUTOSS Studio에 초대합니다.\n${location.origin}/login\nGoogle 로그인 후 초대권을 입력해 주세요.\n${issued.code}`);
            setNotice("초대 문구를 복사했습니다.");
          })}>초대 문구 복사</button>
        </div>}
        <ul className="studio-invite-list" aria-label="최근 초대권">
          {invites?.map(invite => <li key={invite.id}>
            <span>{labels[invite.state]} · {clock.format(invite.expiresAt)} 만료</span>
            {invite.state === "available" && <button disabled={busy} onClick={() => void act(async () => {
              await request({ action: "revoke", id: invite.id });
              setInvites(current => current?.map(item => item.id === invite.id ? { ...item, state: "revoked" } : item));
              if (issued?.id === invite.id) setIssued(undefined);
            })}>미사용 초대권 취소</button>}
          </li>)}
        </ul>
        {invites?.length === 0 && <p>발급된 초대권이 없습니다.</p>}
      </> : <form className="studio-setup" onSubmit={submit}>
        <label>초대권 코드<input className="studio-text" value={code} onChange={event => setCode(event.target.value)}
          required maxLength={80} autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder="invite_…" /></label>
        <button className="studio-primary" type="submit" disabled={busy || !code.trim()}>작업실 열기</button>
      </form>}
    </section>
  </main>;
}
