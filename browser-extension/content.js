(() => {
  const api = globalThis.AgentHubBrowserDOM;
  if (!api || globalThis.agentHubContentReady) return;
  globalThis.agentHubContentReady = true;
  let lastHumanEdit = 0;
  document.addEventListener("input", event => {if (event.isTrusted && event.target?.isContentEditable) lastHumanEdit = Date.now();}, true);
  function snapshot(role, expected, instinctContact) {
    return api.inspect(document, location.href.split("#")[0], role, expected, instinctContact);
  }
  async function execute(message) {
    if (message.action === "snapshot") {
      const state = snapshot(message.role, message.url, message.instinctContact);
      return {ready: true, url: message.url, detail: state.draft ? "실제 대화 확인 · 기존 초안은 보존합니다." : "실제 대화와 빈 입력칸 확인"};
    }
    const job = message.job;
    if (!job || !/^[a-f\d-]{36}$/i.test(job.id) || typeof job.body !== "string" || job.body.length > 40000) throw Error("Hub 요청 번호와 원문이 필요합니다.");
    let state = snapshot(job.role, job.target, message.instinctContact);
    if (message.action === "observe") {
      const found = api.observe(state, job, job.outgoingLinkPattern);
      const proof = row => row && {body: row.body, messageId: row.id, url: job.target};
      return {outgoing: proof(found.outgoing), pending: proof(found.pending), failed:proof(found.failed),receipt: found.incoming && {role: job.role, direction: "received", body: found.incoming.body, messageId: found.incoming.id, url: job.target}};
    }
    if (message.action === "prepare") {
      if (state.draft || Date.now() - lastHumanEdit < 3000) throw Error("기존 초안 또는 사용자의 입력이 있어 보류했습니다. 초안을 덮어쓰지 않습니다.");
      state.editor.focus();
      if (!document.execCommand("insertText", false, job.body)) throw Error("실제 편집기에 원문을 넣지 못했습니다.");
      await new Promise(resolve => setTimeout(resolve, 100));
      state = snapshot(job.role, job.target, message.instinctContact);
      if (api.normalize(state.draft) !== api.normalize(job.body)) throw Error("실제 입력칸의 원문이 다릅니다. 전송하지 않았습니다.");
      return {prepared: true};
    }
    if (message.action === "send") {
      if (api.normalize(state.draft) !== api.normalize(job.body) || !state.send) throw Error("전송 직전 원문과 보내기 버튼을 확인하지 못했습니다.");
      state.send.click();
      return {attempted: true};
    }
    throw Error("지원하지 않는 실제 대화 동작입니다.");
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || message?.scope !== "agent-hub-browser") return;
    execute(message).then(result => respond({ok: true, ...result}), error => respond({ok: false, error: error.message}));
    return true;
  });
})();
