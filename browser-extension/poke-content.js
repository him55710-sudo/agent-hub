(() => {
  const read = globalThis.AgentHubBrowserDOM?.readPokeTelegram;
  if (!read || globalThis.agentHubPokeReady) return;
  globalThis.agentHubPokeReady = true;

  async function observe(collect) {
    const verified = read(document, location.href, false);
    if (!collect) return verified;
    const latest = document.querySelector('#column-center button[aria-label="Go to latest message"]');
    if (latest && latest.getBoundingClientRect().width > 0 && getComputedStyle(latest).visibility !== "hidden") {
      latest.click();
      await new Promise(resolve => setTimeout(resolve, 350));
    }
    const state = read(document, location.href, true);
    const encoder = new TextEncoder();
    let bytes = 0;
    let start = state.bubbles.length;
    for (let i = state.bubbles.length - 1; i >= 0; i--) {
      bytes += encoder.encode(JSON.stringify(state.bubbles[i])).length + 1;
      if (bytes > 85_000) break;
      start = i;
    }
    return {...state, bubbles:state.bubbles.slice(start)};
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || message?.scope !== "agent-hub-browser" ||
        message.action !== "poke-read" || typeof message.collect !== "boolean") return;
    observe(message.collect).then(state => respond({ok:true,...state}),
      error => respond({ok:false,error:error.message}));
    return true;
  });
})();
