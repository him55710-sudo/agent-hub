// Selectors below were inspected in the owner's actual Dot and WhatsApp conversations.
// A markdown style alone cannot identify Dot's sender: both sides use assistant-message.
(() => {
  const normalize = value => String(value || "").replace(/\s+/g, " ").trim();
  const text = element => element ? (element.innerText ?? element.textContent ?? "").trim() : "";
  function target(role, url) {
    if (role === "Dot") return /^https:\/\/chatgpt\.com\/dots\/[a-z0-9~-]+$/i.test(url);
    return role === "Instinct" && url === "https://web.whatsapp.com/";
  }
  function inspect(document, url, role, expected = url) {
    if (!target(role, url) || url !== expected) throw Error("지정한 실제 대화의 주소가 아닙니다.");
    let editors, rows;
    if (role === "Dot") {
      editors = [...document.querySelectorAll('[contenteditable="true"][role="textbox"][aria-label="메시지"]')];
      rows = [...document.querySelectorAll('article.message-row[data-message-id]')].map(row => ({
        id: row.getAttribute("data-message-id"), direction: row.classList.contains("self") ? "self" : row.getAttribute("data-dot-message") === "true" ? "received" : "unknown", body: text(row.querySelector(".message-text")),
      }));
    } else {
      if (text(document.querySelector('#main [data-testid="conversation-info-header-chat-title"]')) !== "Instinct") throw Error("기존 Instinct 1:1 대화를 열어 주세요. 다른 대화로 전송하지 않습니다.");
      editors = [...document.querySelectorAll('#main [data-testid="conversation-compose-box-input"][contenteditable="true"][aria-label="Instinct에 메시지를 입력하세요"]')];
      rows = [...document.querySelectorAll('#main [data-id]')].map(row => {
        const copy = row.querySelector("[data-pre-plain-text]"), metadata = copy?.getAttribute("data-pre-plain-text") || "";
        return {id: row.getAttribute("data-id"), direction: /\]\s*Instinct:\s*$/.test(metadata) ? "received" : /\]\s*[^\n]+:\s*$/.test(metadata) ? "self" : "unknown", body: text(copy)};
      });
    }
    if (editors.length !== 1) throw Error("로그인된 실제 대화의 입력칸을 하나만 확인해야 합니다.");
    const editor = editors[0];
    const buttons = [...document.querySelectorAll("button")].filter(button => button.getAttribute("aria-label") === "보내기" || text(button) === "보내기").filter(button => !button.disabled && button.getAttribute("aria-disabled") !== "true");
    return {editor, draft: text(editor), rows: rows.filter(row => row.id && row.body), send: buttons.length === 1 ? buttons[0] : undefined};
  }
  function observe(snapshot, job) {
    const outgoing = snapshot.rows.findLast(row => row.direction === "self" && normalize(row.body).includes(normalize(job.body)));
    const nonce = new RegExp(`\\brequest_id\\s*:\\s*${job.id}\\b`);
    const incoming = snapshot.rows.findLast(row => row.direction === "received" && nonce.test(row.body) && ((row.body.includes(`AH-DONE ${job.origin.stepId} ${job.role}`) && /^AH-END\s*$/m.test(row.body)) || /AUTOSS-ASK\s*\|/.test(row.body)));
    return {outgoing, incoming};
  }
  globalThis.AgentHubBrowserDOM = {normalize, text, target, inspect, observe};
})();
