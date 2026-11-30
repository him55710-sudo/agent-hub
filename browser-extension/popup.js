const status = document.getElementById("status");
async function request(message) {status.textContent = "확인 중…";const result = await chrome.runtime.sendMessage(message);if (!result?.ok) throw Error(result?.error || "연결을 확인하세요.");return result;}
document.getElementById("save").onclick = () => void request({action: "save", token: document.getElementById("token").value.trim()}).then(() => {document.getElementById("token").value = "";status.textContent = "Hub 연결 완료. 실제 대화 탭을 지정하세요.";}).catch(error => status.textContent = error.message);
for (const button of document.querySelectorAll("[data-role]")) button.onclick = () => void request({action: "bind", role: button.dataset.role}).then(result => status.textContent = result.bound + " 실제 대화 연결 완료").catch(error => status.textContent = error.message);
void request({action: "status"}).then(result => {
  const bindings = [...Object.keys(result.bindings), ...(result.pokeReplies ? ["Poke 답장"] : [])];
  status.textContent = (result.connected ? "Hub 연결됨" : "연결 키가 필요하거나 Hub 대기 중") + "\n지정한 대화: " + (bindings.join(", ") || "없음");
}).catch(error => status.textContent = error.message);
