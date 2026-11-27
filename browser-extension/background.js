const ENDPOINT = "ws://127.0.0.1:39219/agent-hub-browser";
let socket, connecting, authenticated = false;
const pending = new Map(), busy = new Set();
let reconnectTimer;
const send = value => {if (!socket || socket.readyState !== WebSocket.OPEN || !authenticated) throw Error("Hub 연결을 확인하세요.");socket.send(JSON.stringify(value));};
function rpc(value) {
  const requestId = crypto.randomUUID();
  return new Promise((resolve, reject) => {const timer = setTimeout(() => {pending.delete(requestId);reject(Error("Hub 확인 응답이 없어 자동 재전송하지 않습니다."));}, 8000);pending.set(requestId, {resolve, reject, timer});try {send({...value, requestId});} catch (error) {clearTimeout(timer);pending.delete(requestId);reject(error);}});
}
async function boundTab(role, target) {
  const {bindings = {}} = await chrome.storage.local.get("bindings"), binding = bindings[role];
  if (!binding || binding.url !== target) throw Error("확장 버튼에서 실제 대화를 먼저 연결하세요.");
  let tab;try {tab = await chrome.tabs.get(binding.tabId);} catch {}
  if (!tab || tab.url?.split("#")[0] !== target) {
    const matches = (await chrome.tabs.query({})).filter(candidate => candidate.url?.split("#")[0] === target);
    if (matches.length !== 1) throw Error("지정한 실제 대화 탭을 하나만 열어 주세요.");
    tab = matches[0];
  }
  return tab;
}
async function inTab(tab, action, extra) {
  const response = await chrome.tabs.sendMessage(tab.id, {scope: "agent-hub-browser", action, ...extra});
  if (!response?.ok) throw Error(response?.error || "대화 탭을 한 번 새로고침해 연결 스크립트를 불러오세요.");
  return response;
}
async function readiness() {
  const {bindings = {}} = await chrome.storage.local.get("bindings"), roles = {};
  for (const [role, binding] of Object.entries(bindings)) {
    try {roles[role] = await inTab(await boundTab(role, binding.url), "snapshot", {role, url: binding.url});}
    catch (error) {roles[role] = {ready: false, detail: error.message, url: binding.url};}
  }
  send({type: "pong", roles});
}
async function handleJob(job) {
  if (busy.has(job.id)) return;busy.add(job.id);
  try {
    const tab = await boundTab(job.role, job.target);
    if (job.state === "claimed") {
      await rpc({type: "phase", id: job.id, phase: "prepared"});
      await inTab(tab, "prepare", {job});
      await rpc({type: "phase", id: job.id, phase: "sending"});
      job.state = "sending";
      await inTab(tab, "send", {job});
    }
    const observed = await inTab(tab, "observe", {job});
    if (observed.outgoing && !job.outgoing) {await rpc({type: "phase", id: job.id, phase: "sent", proof: observed.outgoing});job.outgoing = observed.outgoing;}
    if (observed.pending) await rpc({type: "phase", id: job.id, phase: "provider-pending", proof: observed.pending});
    if (observed.receipt && (job.outgoing || observed.pending || job.providerPending)) await rpc({type: "reply", id: job.id, receipt: observed.receipt});
    else if (job.state === "prepared" && !observed.outgoing && !observed.pending) await rpc({type: "phase", id: job.id, phase: "attention", detail: "입력 준비 단계에서 연결이 중단됐습니다. 실제 초안과 대화를 확인한 뒤 새 요청으로 이어가세요."});
  } catch (error) {
    try {await rpc({type: "phase", id: job.id, phase: ["sending", "sent", "uncertain"].includes(job.state) ? "uncertain" : "attention", detail: error.message});} catch {}
  } finally {busy.delete(job.id);}
}
async function connect() {
  if (authenticated && socket?.readyState === WebSocket.OPEN) return;
  if (connecting) return connecting;
  connecting = (async () => {
    const {token, enabled = true} = await chrome.storage.local.get(["token", "enabled"]);
    if (!token || !enabled) throw Error("Hub의 연결 키를 저장하세요.");
    await new Promise((resolve, reject) => {
      authenticated = false;const currentSocket = new WebSocket(ENDPOINT);socket = currentSocket;
      const timer = setTimeout(() => {currentSocket.close();reject(Error("이 PC의 Agent Hub가 실행 중인지 확인하세요."));}, 8000);
      currentSocket.onopen = () => currentSocket.send(JSON.stringify({type: "auth", token}));
      currentSocket.onmessage = event => {
        if(socket !== currentSocket)return;
        let input;try {input = JSON.parse(event.data);} catch {return;}
        if (input.type === "authenticated") {clearTimeout(timer);authenticated = true;resolve();void readiness().catch(() => {});}
        else if (input.type === "ack" || input.type === "error") {
          const task = pending.get(input.requestId);if (task) {clearTimeout(task.timer);pending.delete(input.requestId);input.type === "ack" ? task.resolve() : task.reject(Error(input.error));}
          else if (!authenticated && input.type === "error") {clearTimeout(timer);reject(Error(input.error));}
        } else if (input.type === "ping") void readiness().catch(() => {});
        else if (input.type === "job") void handleJob(input.job);
      };
      currentSocket.onclose = () => {clearTimeout(timer);reject(Error("Hub 연결이 종료됐습니다."));if(socket !== currentSocket)return;authenticated = false;for (const p of pending.values()) {clearTimeout(p.timer);p.reject(Error("연결이 끊겨 전송 여부를 확인해야 합니다."));}pending.clear();clearTimeout(reconnectTimer);reconnectTimer = setTimeout(() => void connect().catch(() => {}), 2000);};
      currentSocket.onerror = () => {};
    });
  })().finally(() => {connecting = undefined;});
  return connecting;
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  // Only the extension popup may change credentials or bindings. Page scripts cannot.
  if (sender.id !== chrome.runtime.id || sender.tab || !sender.url?.startsWith(chrome.runtime.getURL("popup.html"))) return;
  (async () => {
    if (message.action === "save") {if (!/^[A-Za-z0-9_-]{43}$/.test(message.token || "")) throw Error("Hub에서 표시한 연결 키를 그대로 붙여 넣으세요.");await chrome.storage.local.set({token: message.token, enabled: true});const previous=socket;socket=undefined;authenticated=false;previous?.close();if(connecting)await connecting.catch(()=>{});await connect();return {connected: true};}
    if (message.action === "status") {const {bindings = {}} = await chrome.storage.local.get("bindings");return {connected: authenticated, bindings};}
    if (message.action === "bind") {
      const [tab] = await chrome.tabs.query({active: true, currentWindow: true});const role = message.role,url = tab?.url?.split("#")[0];
      if (!tab || !["Dot", "Instinct"].includes(role)) throw Error("현재 실제 대화를 먼저 여세요.");
      const state = await inTab(tab, "snapshot", {role, url});if (!state.ready) throw Error("실제 대화 입력칸을 확인하세요.");
      await connect();await rpc({type: "bind", role, url, recipient: role});const {bindings = {}} = await chrome.storage.local.get("bindings");bindings[role] = {tabId: tab.id, url};await chrome.storage.local.set({bindings});await readiness();return {connected: true, bound: role};
    }
    throw Error("지원하지 않는 확장 연결 동작입니다.");
  })().then(result => respond({ok: true, ...result}), error => respond({ok: false, error: error.message}));return true;
});
chrome.runtime.onStartup.addListener(() => void connect().catch(() => {}));
chrome.runtime.onInstalled.addListener(() => {chrome.alarms.create("hub-reconnect", {periodInMinutes: 0.5});void connect().catch(() => {});});
chrome.alarms.onAlarm.addListener(alarm => {if (alarm.name === "hub-reconnect") void connect().catch(() => {});});
void connect().catch(() => {});
