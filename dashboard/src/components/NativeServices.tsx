"use client";
import "./native-services.css";
import NativeChat from "./NativeChat";
import BrowserConnection from "./BrowserConnection";
import CueWebhookConnection from "./CueWebhookConnection";
import CueDesktopConnection from './CueDesktopConnection';
import ServiceSetup from "./ServiceSetup";
import type { AndroidNote } from "@/lib/android-notion";
import { useEffect, useRef, useState } from "react";
import type { ServiceSetup as Setup, SetupRole } from "@/lib/service-setup";
import type { ActiveRole } from "@/lib/operating-guide";
import type { AndroidRuntime } from "@/lib/android-runtime";
import type {
  AndroidApp,
  AndroidConfig,
  AndroidJob,
  AndroidNode,
} from "@/lib/android-bridge";
type Mobile = {
  installed: boolean;
  connected: boolean;
  detail: string;
  config: AndroidConfig;
  packages: string[];
  jobs: AndroidJob[];
  runtimes?: { id: AndroidRuntime; label: string; installed: boolean }[];
  sdk?: number;
  androidVersion?: string;
  notes?: Record<string, AndroidNote>;
};
type Services = {
  pageId?: string;
  deliveries: { id: string; topic: string; state: string; threadId?: string }[];
};
const androidRoles = ["Cue", "Pickle", "Vooy"] as const;
type AndroidScope = "" | typeof androidRoles[number];
async function api(path: string, body?: object) {
  const r = await fetch(
    path,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : { cache: "no-store" },
  );
  const v = await r.json();
  if (!r.ok) throw Error(v.error || v.delivery?.detail || "연결을 확인하세요.");
  return v;
}
export default function NativeServices() {
  const [mobile, setMobile] = useState<Mobile>(),
    [services, setServices] = useState<Services>();
  const [role, setRole] = useState<ActiveRole>("Pickle"),
    [address, setAddress] = useState("127.0.0.1:5555"),
    [pkg, setPackage] = useState("");
  const [nodes, setNodes] = useState<AndroidNode[]>([]),
    [shot, setShot] = useState(0),
    [selectors, setSelectors] = useState({ input: "", send: "", response: "" });
  const [message, setMessage] = useState(""),
    [cue, setCue] = useState(""),
    [setupNotice, setSetupNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const cueId = useRef<string | undefined>(undefined),
    phoneId = useRef<string | undefined>(undefined);
  const [runtime, setRuntime] = useState<AndroidRuntime>("app-player");
  const [scope,setScope] = useState<AndroidScope>("");
  const activeScope = useRef<AndroidScope>("");
  const initialized = useRef(false);
  const setupRole = useRef<AndroidScope>("");
  const androidPanel = useRef<HTMLElement>(null);
  const browserPanel = useRef<HTMLDivElement>(null);
  const webhookPanel = useRef<HTMLDivElement>(null);
  const cueDesktopPanel=useRef<HTMLDivElement>(null);
  async function refresh(selected: AndroidScope = scope) {
    const [m, s] = await Promise.allSettled([
      api("/api/android-bridge"+(selected?"?role="+selected:"")),
      api("/api/service-control"),
    ]);
    if (m.status === "fulfilled" && activeScope.current === selected) {
      if (!selected && setupRole.current && m.value.config.devices?.[setupRole.current]) {
        selectScope(setupRole.current);
        return;
      }
      setMobile(m.value);
      if (!initialized.current) {
        initialized.current = true;
        const selected = m.value.config.runtime ?? (Object.keys(m.value.config.apps).length ? "app-player" : m.value.runtimes?.some((r: {id:string;installed:boolean})=>r.id==="desktop"&&r.installed) ? "desktop" : "app-player");
        setRuntime(selected);
        setAddress(selected === "desktop" && !m.value.config.runtime ? "127.0.0.1:6610" : m.value.config.serial);
        const app = activeScope.current || setupRole.current || (m.value.config.devices?.Pickle ?
          androidRoles.find(key=>!m.value.config.devices?.[key]) : "Pickle");
        setupRole.current = "";
        if (app) {setRole(app);setPackage(m.value.config.apps[app]?.package || "");}
      }
    }
    if (s.status === "fulfilled") setServices(s.value);
  }
  useEffect(() => {
    void refresh(scope);
    const t = setInterval(() => void refresh(scope), 10000);
    return () => clearInterval(t);
  }, [scope]);
  function selectScope(selected: AndroidScope) {
    activeScope.current=selected;
    initialized.current=false;
    setScope(selected);
    setMobile(undefined);
    setNodes([]);setShot(0);setPackage("");setSelectors({input:"",send:"",response:""});
    phoneId.current=undefined;
    setSetupNotice("");
  }
  function openSettings(selected: SetupRole, route?: Setup["route"]) {
    const reveal = (control?: HTMLElement | null) => {
      control?.focus({ preventScroll: true });
      control?.scrollIntoView({ block: "start" });
    };
    if(route==='native-desktop'){
      const details=cueDesktopPanel.current?.querySelector('details');if(details)details.open=true;
      reveal(details?.querySelector('summary'));return;
    }
    if (selected === "Dot" || selected === "Instinct") {
      const details = browserPanel.current?.querySelector("details");
      if (details) details.open = true;
      reveal(details?.querySelector("summary"));
      return;
    }
    if (route === "cue-webhook") {
      reveal(webhookPanel.current);
      return;
    }
    if (selected === "Poke") return;
    if (message.trim() && role !== selected) {
      setError("작성 중인 메시지를 완료하거나 비운 뒤 다른 Android 앱을 선택하세요.");
    } else {
      const nextScope = mobile?.config.devices?.[selected] ? selected : "";
      if (nextScope !== scope || !mobile) {
        setupRole.current = selected;
        if (nextScope !== scope) selectScope(nextScope);
      } else if (role !== selected) {
        setRole(selected); setPackage(mobile.config.apps[selected]?.package || "");
        setNodes([]); setShot(0); setSelectors({ input: "", send: "", response: "" });
        phoneId.current = undefined;
        setSetupNotice("");
      }
    }
    reveal(androidPanel.current);
  }
  async function connectDevice() {
    const result = await act("/api/android-bridge",{action:"connect",serial:address,runtime,role:scope || undefined}) as Mobile | undefined;
    if (!result) return;
    setPackage(result.config.apps[scope || role]?.package || "");
    setNodes([]);setShot(0);setSelectors({input:"",send:"",response:""});
    phoneId.current=undefined;
  }
  async function act(path: string, body: object) {
    setBusy(true);
    setError("");
    try {
      const r = await api(path, body);
      await refresh(activeScope.current);
      return r;
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function capture() {
    const r = await act("/api/android-bridge", {
      action: "capture",
      role,
      open: !!mobile?.config.apps[role],
    });
    if (r) {
      setNodes(r.nodes);
      setShot(Date.now());
    }
  }
  async function setupChat() {
    setSetupNotice("");
    const result = await act("/api/android-bridge", { action: "setup-chat", role });
    if (!result) return;
    setPackage(result.package);
    setSetupNotice(result.state === "saved"
      ? role + " 채팅을 연결했습니다. 첫 요청에서 전송 버튼과 원문을 확인합니다."
      : role + " 채팅을 확인했습니다. 기존 연결 설정을 사용합니다.");
  }
  async function map() {
    const app: AndroidApp = { package: pkg };
    if (pkg === "com.pickle.client" && ["첨부 추가","채팅"].every(marker=>nodes.some(n=>n.packageName===pkg && (n.text===marker || n.description===marker))))
      app.requiredMarkers=["첨부 추가","채팅"];
    if (pkg === "ai.manus.agents" && ["채팅","음성 통화"].every(marker=>nodes.some(n=>n.packageName===pkg && n.description===marker)))
      app.requiredMarkers=["채팅","음성 통화"];
    if (pkg === "com.vooy.mobile" && ["추가 메뉴","대화방 메뉴 열기"].every(marker=>nodes.some(n=>n.packageName===pkg && n.description===marker)))
      app.requiredMarkers=["추가 메뉴","대화방 메뉴 열기"];
    for (const key of ["input", "send", "response"] as const) {
      const n = nodes.find((n) => String(n.index) === selectors[key]);
      if (n)
        app[key] = {
          resource: n.resource,
          description: key === "response" ? "" : n.description,
          className: n.className,
          ...(key === "send" && pkg === "ai.manus.agents" && n.className === "android.widget.ImageView" && !n.resource && !n.description ? {anchor:"input-bottom-right" as const}:{}),
        };
    }
    await act("/api/android-bridge", { action: "map", role, app });
  }
  return (
    <div className="ops-desk native-services">
      <ServiceSetup openSettings={openSettings} busy={busy}/>
      <div ref={cueDesktopPanel} tabIndex={-1}><CueDesktopConnection/></div>
      <div ref={webhookPanel} tabIndex={-1}><CueWebhookConnection/></div>
      <details className="ops-card"><summary>Android 앱의 기존 Cue 대화</summary><NativeChat role="Cue"/></details>
      <div ref={browserPanel}><BrowserConnection/></div>
      <details className="ops-card">
        <summary>Cue에게 메일로 자료 전달</summary>
        <p>
          요청은 실제 Cue 전용 메일로 전달합니다. Cue의 배정과 각 서비스의
          회신을 원문으로 확인할 수 있습니다.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            cueId.current ??= crypto.randomUUID();
            void act("/api/service-control", {
              action: "cue",
              id: cueId.current,
              message: cue,
            }).then((r) => {
              if (r) {
                cueId.current = undefined;
                setCue("");
              }
            });
          }}
        >
          <textarea
            aria-label="실제 Cue에 맡길 일"
            required
            maxLength={6000}
            value={cue}
            onChange={(e) => {
              cueId.current = undefined;
              setCue(e.target.value);
            }}
            placeholder="목표, 필요한 산출물과 완료 조건을 알려주세요."
          />
          <button className="ops-primary" disabled={busy || !cue.trim()}>
            실제 Cue에 요청 보내기
          </button>
        </form>
        <div className="ops-links">
          {services?.pageId && (
            <a
              href={
                "https://app.notion.com/p/" +
                services.pageId.replaceAll("-", "")
              }
              target="_blank"
              rel="noreferrer"
            >
              Notion 운영 기록 ↗
            </a>
          )}
          <a
            href="https://github.com/him55710-sudo/agent-hub"
            target="_blank"
            rel="noreferrer"
          >
            비공개 GitHub ↗
          </a>
          <a href="#live">Codex 개발 작업실 →</a>
        </div>
      </details>
      <section className="ops-card" ref={androidPanel} tabIndex={-1} aria-label="Android 실제 앱 연결">
        <h2>Android · 실제 앱 연결</h2>
        <p>{mobile && runtime !== (mobile.config.runtime ?? "app-player") ? "선택한 Android 환경의 연결 버튼을 눌러 확인하세요." : mobile?.detail || "설치와 연결 상태 확인 중…"}</p>
        {mobile?.androidVersion && <p>현재 연결 기기: Android {mobile.androidVersion}</p>}
        <p className="ops-meta">
          앱에 로그인한 뒤 로컬 ADB 주소와 실제 채팅 화면을 연결하세요.
        </p>
        <label>
          기기를 사용할 앱
          <select value={scope} disabled={busy} onChange={e=>selectScope(e.target.value as AndroidScope)}>
            <option value="">공용 기기</option>
            {androidRoles.map(agent=><option value={agent} key={agent}>{agent} 전용 기기</option>)}
          </select>
        </label>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void connectDevice();
          }}
        >
          <label>
            Android 실행 환경
            <select value={runtime} onChange={e=>{
              const selected=e.target.value as AndroidRuntime;
              setRuntime(selected);
              const port = selected === "desktop" ? 6610 : selected === "sdk" ? 5557 : 5555;
              const current = mobile?.config.runtime ?? "app-player";
              setAddress((selected === current && mobile?.config.serial) || `127.0.0.1:${port}`);
              setNodes([]);setShot(0);setPackage("");setSelectors({input:"",send:"",response:""});
            }}>
              {(mobile?.runtimes || [{id:"app-player",label:"BlueStacks 5 App Player",installed:mobile?.installed}]).map(r=><option key={r.id} value={r.id}>{r.label}{r.id==="app-player"?" / ADB 터널":""}{r.installed ? "" : " · 설치 필요"}</option>)}
            </select>
          </label>
          <label>
            로컬 ADB 주소
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
          </label>
          <button disabled={busy || !(mobile?.runtimes ? mobile.runtimes.find(r=>r.id===runtime)?.installed : mobile?.installed)}>
            로컬 Android 연결
          </button>
        </form>
        {scope && mobile?.config.devices?.[scope] && <button disabled={busy} onClick={async()=>{
          initialized.current=false;
          setNodes([]);setShot(0);setSelectors({input:"",send:"",response:""});
          await act("/api/android-bridge",{action:"share-device",role:scope});
        }}>공용 기기로 돌아가기</button>}
        <div className="ops-links">
          <a
            href={runtime === "sdk" ? "https://developer.android.com/studio/run/emulator-commandline" : runtime === "desktop" ? "https://support.bluestacks.com/hc/en-us/articles/50160237316237-How-to-Use-BlueStacks-Desktop-with-AI-Agents" : "https://support.bluestacks.com/hc/en-us/articles/23925869130381-How-to-enable-Android-Debug-Bridge-on-BlueStacks-5"}
            target="_blank"
            rel="noreferrer"
          >
            공식 ADB 설정 안내 ↗
          </a>
          <a href="https://play.google.com/store/apps/details?id=com.pickle.client" target="_blank" rel="noreferrer">Pickle Google Play ↗</a>
        </div>
        {mobile?.connected && runtime === (mobile.config.runtime ?? "app-player") &&
          (scope || !mobile.config.devices?.[role]) && (
          <>
            <label>
              실제 앱
              <select
                value={role}
                disabled={!!scope}
                onChange={(e) => {
                  const r = e.target.value as ActiveRole;
                  setRole(r);
                  setPackage(mobile.config.apps[r]?.package || "");
                  setNodes([]);
                  setShot(0);
                  setSelectors({input:"",send:"",response:""});
                  phoneId.current = undefined;
                  setSetupNotice("");
                }}
              >
                {androidRoles.filter(agent=>scope ? agent === scope : !mobile.config.devices?.[agent]).map(agent => (
                  <option key={agent}>{agent}</option>
                ))}
              </select>
            </label>
            <p>BlueStacks에서 선택한 앱에 로그인하고, 입력칸이 비어 있는 채팅을 열어 두세요.</p>
            <button type="button" className="ops-primary" disabled={busy} onClick={() => void setupChat()}>
              현재 {role} 채팅 자동 연결
            </button>
            {setupNotice && <p role="status">{setupNotice}</p>}
            <details>
              <summary>설치된 앱 직접 선택</summary>
              <label>
                Android 앱 패키지
                <select
                  value={pkg}
                  onChange={(e) => setPackage(e.target.value)}
                >
                  <option value="">설치된 앱 선택</option>
                  {mobile.packages.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </label>
              <button disabled={busy || !pkg} onClick={() => void map()}>
                이 서비스의 실제 앱으로 연결
              </button>
              <p>
                Google Play와 서비스 로그인은 BlueStacks 화면에서 완료하세요.
              </p>
            </details>
            <button disabled={busy} onClick={() => void capture()}>
              실제 앱 화면 확인
            </button>
            {shot > 0 && (
              <div className="native-capture">
                <img
                  src={"/api/android-bridge?screenshot=" + shot + "&role=" + role}
                  alt="로컬 Android에서 직접 읽은 실제 앱 화면"
                  style={{ maxWidth: "100%", width: 340, borderRadius: 12 }}
                />
                <details>
                  <summary>현재 채팅의 입력·전송·답변 요소</summary>
                  {(
                    [
                      ["input", "메시지 입력칸"],
                      ["send", "전송 버튼"],
                      ["response", "에이전트 답변"],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key}>
                      {label}
                      <select
                        value={selectors[key]}
                        onChange={(e) =>
                          setSelectors((s) => ({ ...s, [key]: e.target.value }))
                        }
                      >
                        <option value="">화면 요소 선택</option>
                        {nodes
                          .filter(
                            (n) => !n.password && (n.resource || n.description),
                          )
                          .map((n) => (
                            <option value={n.index} key={n.index}>
                              {n.index} ·{" "}
                              {n.text.slice(0, 55) ||
                                n.description ||
                                n.resource}
                            </option>
                          ))}
                      </select>
                    </label>
                  ))}
                  <button disabled={busy || !pkg} onClick={() => void map()}>
                    실제 채팅 연결 저장
                  </button>
                </details>
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                phoneId.current ??= crypto.randomUUID();
                void act("/api/android-bridge", {
                  action: "send",
                  id: phoneId.current,
                  role,
                  body: message,
                }).then((r) => {
                  if (r) {
                    phoneId.current = undefined;
                    setMessage("");
                  }
                });
              }}
            >
              <textarea
                aria-label="실제 앱에 보낼 메시지"
                maxLength={3000}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="이 앱에서 실제로 수행할 요청"
              />
              <small>
                ADB 문자 입력은 원문을 포함한 Unicode JSON 형식으로 앱에
                전달합니다. 입력 내용을 대조한 뒤 전송합니다.
              </small>
              <button
                disabled={
                  busy ||
                  !message.trim() ||
                  !mobile.config.apps[role]?.input
                }
              >
                {role} {mobile.config.apps[role]?.send ? "실제 앱에서 전송" : "앱 초안 준비"}
              </button>
            </form>
          </>
        )}
      </section>
      {mobile?.jobs
        .filter(job=>scope ? job.role===scope : !mobile.config.devices?.[job.role])
        .slice()
        .reverse()
        .map((j) => (
          <details className="ops-card" key={j.id}>
            <summary>
              {j.role} ·{" "}
              {j.state === "reply"
                ? "실제 답변 확인"
                : j.state === "submitted"
                  ? "앱 전송 · 답변 대기"
                  : j.state === "prepared" ? "앱 초안 준비 · 전송 대기"
                  : "전송 확인 필요"}
            </summary>
            <p>{j.body}</p>
            <p>{j.detail}</p>
            {j.reply && <pre>{j.reply}</pre>}
            {j.reply && <p>Notion {mobile.notes?.[j.id]?.state === "saved" ? "자동 기록 완료" : mobile.notes?.[j.id]?.state === "retry" ? "연결 복구 후 자동 재시도" : "기록 대기"}</p>}
            {j.state === "prepared" && <button disabled={busy || !mobile.connected || !mobile.config.apps[j.role]?.send} onClick={()=>void act("/api/android-bridge",{action:"submit",id:j.id})}>준비된 요청 보내기</button>}
            <button
              disabled={busy || !mobile.connected}
              onClick={() =>
                void act("/api/android-bridge", { action: "reply", id: j.id })
              }
            >
              실제 앱에서 답변 읽기
            </button>
          </details>
        ))}
      {services?.deliveries.length ? (
        <section className="ops-card">
          <h2>Cue 요청 기록</h2>
          {services.deliveries.map((d) => (
            <p key={d.id}>
              {d.topic} ·{" "}
              {d.state === "sent" ? "메일 발송 확인" : "발송 상태 확인 필요"}{" "}
              {d.threadId && <a href={"#mail/" + d.threadId}>실제 스레드 →</a>}
            </p>
          ))}
        </section>
      ) : null}
      {error && (
        <p role="alert" className="hub-alert">
          {error}
        </p>
      )}
    </div>
  );
}
