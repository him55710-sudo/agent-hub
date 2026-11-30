// Selectors below were inspected in the owner's actual Dot and WhatsApp conversations.
// A markdown style alone cannot identify Dot's sender: both sides use assistant-message.
(() => {
  const normalize = value => String(value || "").replace(/\s+/g, " ").trim();
  const text = element => element ? (element.innerText ?? element.textContent ?? "").trim() : "";
  function dotDraft(editor) {
    const paragraphs = [...editor.childNodes];
    if (!paragraphs.length || !paragraphs.every(node => node.nodeName === "P")) return text(editor);
    return paragraphs.map(paragraph => {
      if (paragraph.childNodes.length === 1 && paragraph.firstChild.nodeName === "BR") return "";
      const copy = paragraph.cloneNode(true);
      for (const br of copy.querySelectorAll("br")) br.replaceWith("\n");
      return copy.textContent;
    }).join("\n").trim();
  }
  function dotText(element) {
    if (!element?.querySelector("ol")) return text(element);
    const copy=element.cloneNode(true);
    for(const list of copy.querySelectorAll("ol")){
      let number=Number(list.getAttribute("start")||1);
      for(const item of [...list.children].filter(node=>node.tagName==="LI")){
        if(item.hasAttribute("value"))number=Number(item.getAttribute("value"));
        item.prepend(number++ + ". ");
      }
    }
    for(const br of copy.querySelectorAll("br"))br.replaceWith("\n");
    for(const block of copy.querySelectorAll("div,p,li,blockquote,h1,h2,h3,h4,h5,h6,pre"))block.append("\n");
    return copy.textContent.trim();
  }
  function whatsappText(element, outgoing) {
    const formatted = outgoing && element?.querySelector?.("[data-app-text-template]");
    if (!formatted && !element?.querySelector?.("img[data-plain-text]") && !element?.querySelector?.('span[data-testid="selectable-text"]')) return text(element);
    const spans = [...element.querySelectorAll('span[data-testid="selectable-text"]')];
    const containers = spans.filter(span => !spans.some(other => other !== span && other.contains(span)));
    const copy = (containers.length === 1 ? containers[0] : element).cloneNode(true);
    for (const preview of copy.querySelectorAll('[data-testid="link-preview-container"]')) preview.remove();
    if (formatted) {
      for (const part of copy.querySelectorAll("[data-app-text-template]")) {
        const [open, close] = part.getAttribute("data-app-text-template").split("${appText}");
        if (open === close && ["_", "*", "~", "`", "```"].includes(open)) {
          part.prepend(open);
          part.append(close);
        }
      }
    }
    for (const image of copy.querySelectorAll("img[data-plain-text]"))
      image.replaceWith(image.getAttribute("data-plain-text").replace(/[\uFE0E\uFE0F]/g, ""));
    for (const list of copy.querySelectorAll("ol")) {
      let number = Number(list.getAttribute("start") || 1);
      for (const item of [...list.children].filter(child => child.tagName === "LI")) {
        if (item.hasAttribute("value")) number = Number(item.getAttribute("value"));
        item.prepend(number++ + ". ");
      }
    }
    for (const br of copy.querySelectorAll("br")) br.replaceWith("\n");
    for (const block of copy.querySelectorAll("div,p,li,blockquote")) block.append("\n");
    return copy.textContent.trim();
  }
  function target(role, url) {
    if (role === "Dot") return /^https:\/\/chatgpt\.com\/dots\/[a-z0-9~-]+$/i.test(url);
    return role === "Instinct" && url === "https://web.whatsapp.com/";
  }
  function canonicalAddress(role, url, instinctContact) {
    const saved = role === "Instinct" && url === instinctContact &&
      /^https:\/\/web\.whatsapp\.com\/send\?phone=[1-9]\d{6,14}$/.test(url);
    return saved ? "https://web.whatsapp.com/" : url;
  }
  function mayRestoreInstinct(document, url) {
    if (url !== "https://web.whatsapp.com/" || document.querySelector('[role="dialog"]')) return false;
    const chatList = document.querySelector("#pane-side");
    if (!chatList) {
      const body = text(document.body);
      return document.readyState === "complete" && /\bWhatsApp\b/i.test(document.title) &&
        !!document.querySelector("#app,.app-wrapper-web") && !document.querySelector('#main, [contenteditable="true"]') &&
        body.length < 360 && /loading|불러오는\s*중|로드\s*중/i.test(body) &&
        !/QR|link (?:your|a) device|기기.{0,15}연결|코드.{0,15}스캔/i.test(body);
    }
    const title = document.querySelector('#main [data-testid="conversation-info-header-chat-title"]');
    return text(title) !== "Instinct" &&
      ![...document.querySelectorAll('#main [contenteditable="true"]')].some(editor => text(editor));
  }
  function inspect(document, url, role, expected = url, instinctContact) {
    url = canonicalAddress(role, url, instinctContact);
    if (!target(role, url) || url !== expected) throw Error("지정한 실제 대화의 주소가 아닙니다.");
    let editors, rows;
    if (role === "Dot") {
      editors = [...document.querySelectorAll('[contenteditable="true"][role="textbox"][aria-label="메시지"]')];
      rows = [...document.querySelectorAll('article.message-row[data-message-id]')].map(row => ({
        id: row.getAttribute("data-message-id"), direction: row.classList.contains("self") ? "self" : row.getAttribute("data-dot-message") === "true" ? "received" : "unknown", body: dotText(row.querySelector(".message-text")),
      }));
    } else {
      if (text(document.querySelector('#main [data-testid="conversation-info-header-chat-title"]')) !== "Instinct") throw Error("기존 Instinct 1:1 대화를 열어 주세요. 다른 대화로 전송하지 않습니다.");
      editors = [...document.querySelectorAll('#main [data-testid="conversation-compose-box-input"][contenteditable="true"][aria-label="Instinct에 메시지를 입력하세요"]')];
      rows = [...document.querySelectorAll('#main [data-id]')].map(row => {
        const copy = row.querySelector("[data-pre-plain-text]"), metadata = copy?.getAttribute("data-pre-plain-text") || "";
        const direction = /\]\s*Instinct:\s*$/.test(metadata) ? "received" : /\]\s*[^\n]+:\s*$/.test(metadata) ? "self" : "unknown";
        const status = row.querySelector('[data-testid="msg-meta"]');
        const failed = direction === "self" && [...row.querySelectorAll('[aria-label],[data-icon]')].some(icon =>
          /^(?:문제가 발생했습니다\. 자세히 알아보려면 클릭하세요\.|Something went wrong\. Click to learn more\.|전송 실패|not sent)$/i.test((icon.getAttribute('aria-label')||'').trim()) || icon.getAttribute('data-icon')==='msg-error');
        const pending = direction === "self" && !!status && [...status.querySelectorAll('[aria-label],[data-icon]')].some(icon =>
          /^(?:대기 중|waiting for network|pending|msg-time|msg-error|전송 실패|not sent)$/i.test((icon.getAttribute("aria-label") || "").trim()) ||
          /^(?:msg-time|msg-error)$/.test(icon.getAttribute("data-icon") || ""));
        return {id: row.getAttribute("data-id"), direction, body: whatsappText(copy, direction === "self"), pending,failed};
      });
    }
    if (editors.length !== 1) throw Error("로그인된 실제 대화의 입력칸을 하나만 확인해야 합니다.");
    const editor = editors[0];
    const buttons = [...document.querySelectorAll("button")].filter(button => button.getAttribute("aria-label") === "보내기" || text(button) === "보내기").filter(button => !button.disabled && button.getAttribute("aria-disabled") !== "true");
    return {editor, draft: role === "Dot" ? dotDraft(editor) : text(editor), rows: rows.filter(row => row.id && row.body), send: buttons.length === 1 ? buttons[0] : undefined};
  }
  function observe(snapshot, job, outgoingLinkPattern) {
    const wanted = normalize(job.body);
    const rendered = job.role === "Dot" ? wanted.split(/(`+[\s\S]*?`+)/).map((s,i)=>i%2?s:s.replace(/(?<!\\)\\~/g,"~")).join("") : wanted;
    const renderedLinks = job.role === "Dot" && outgoingLinkPattern ? new RegExp(outgoingLinkPattern) : undefined;
    const own = snapshot.rows.findLast(row => {
      if (row.direction !== "self") return false;
      const actual = normalize(row.body);
      return actual.includes(wanted) || actual.includes(rendered) || renderedLinks?.test(actual);
    });
    const nonce = new RegExp(`\\brequest_id\\s*:\\s*${job.id}\\b`);
    const incoming = snapshot.rows.findLast(row => row.direction === "received" && nonce.test(row.body) && ((row.body.includes(`AH-DONE ${job.origin.stepId} ${job.role}`) && /^AH-END\s*$/m.test(row.body)) || /AUTOSS-ASK\s*\|/.test(row.body)));
    const pending = job.role === "Instinct" && own?.pending ? own : undefined;
    const failed = job.role === "Instinct" && own?.failed ? own : undefined;
    return {outgoing: pending || failed ? undefined : own, pending:failed?undefined:pending,failed,incoming};
  }
  function expandableRequest(row, job) {
    if (row.body.includes(job.id)) return row.direction === "self" || row.direction === "received";
    if (row.direction !== "self") return false;
    const body = normalize(row.body);
    const prefix = body.replace(/(?:…|\.{3})(?:\s*(?:더 알아보기|더 보기|read more|see more))?\s*$/i, "").trimEnd();
    return prefix !== body && prefix.length >= 160 && normalize(job.body).startsWith(prefix);
  }
  function readPokeTelegram(document, url, collect) {
    const chat = document.querySelector("#column-center .chat.active");
    if (url !== "https://web.telegram.org/k/#@interaction_poke_bot" ||
        !/^Poke(?:\s|$)/.test(text(chat?.querySelector(".chat-info"))))
      throw Error("연결한 Poke 개인 Telegram 대화를 확인하세요.");
    if (!collect) return {ready:true, url};
    const bubbles = [...chat.querySelectorAll(".bubble[data-mid]")].slice(-120).map(row => {
      const seconds = Number(row.getAttribute("data-timestamp"));
      const time = new Date(seconds * 1000);
      const incoming = row.classList.contains("is-in") && !row.classList.contains("is-out");
      return {
        id: row.getAttribute("data-mid") || "",
        body: incoming ? text(row.querySelector("[data-message-text-source]")) : "",
        at: seconds > 0 && Number.isFinite(time.getTime()) ? time.toISOString() : "",
        incoming,
      };
    });
    return {ready:true, url, bubbles};
  }
  globalThis.AgentHubBrowserDOM = {normalize, text, target, mayRestoreInstinct, inspect, observe, expandableRequest, readPokeTelegram};
})();
