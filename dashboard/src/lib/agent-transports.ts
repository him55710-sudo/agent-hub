import { androidDeviceConfig, recentAndroidChat } from "./android-bridge";
import { managedAndroidReady } from "./android-runtime";
import { browserAutomationHeld, browserPokePrivateState, browserStatus } from "./browser-bridge";
import { cueWebhookConfig, cueWebhookPreferred } from "./cue-webhook";
import { egoPokePrivateReady } from "./ego-bridge";
import { pokeReady } from "./poke";
import { readPokeSignal } from "./provider-status";
import {cueDesktopEnabled} from './cue-desktop';

type Readiness = "ready" | "unconfigured" | "paused" | "unavailable" | "limited" | "unobserved";
type Transport = "android" | "browser" | "poke-telegram" | "cue-webhook" | "native-desktop";
type Route = { transport: Transport; state: Readiness; reason?: string };
const route = (transport: Transport, state: Readiness, reason?: string): Route =>
  ({ transport, state, ...(reason ? { reason } : {}) });

export function androidTransportStatus(dir: string, role: "Cue" | "Pickle" | "Vooy", now = Date.now()) {
  const config = androidDeviceConfig(dir, role), app = config.apps[role];
  if (!app?.input || !app.send || !app.response || !app.requiredMarkers?.length)
    return route("android", "unconfigured", "chat-binding");
  if (!managedAndroidReady(config.serial, config.runtime ?? "app-player", now))
    return route("android", "unavailable", "android-boot");
  return recentAndroidChat(dir, role, now) ? route("android", "ready") :
    route("android", "unobserved", "chat-check");
}

export function agentTransports(dir: string, now = Date.now()) {
  const browser = browserStatus(dir, false);
  const manual=browserAutomationHeld(dir,now);
  const web = (role: "Dot" | "Instinct") => {
    if(manual)return route("browser","paused","수동 조작 중");
    if (!browser.paired || !browser.bindings[role]) return route("browser", "unconfigured", "chat-binding");
    if (browser.paused) return route("browser", "paused");
    if (!browser.connected) return route("browser", "unavailable", "browser-session");
    const check = browser.roles[role], age = now - Date.parse(check?.checkedAt ?? "");
    if (!(age >= 0 && age < 45_000)) return route("browser", "unobserved", "chat-check");
    return check.ready ? route("browser", "ready") : route("browser", "unavailable", "chat-check");
  };

  const poke = () => {
    if(manual)return route("poke-telegram","paused","수동 조작 중");
    if (!pokeReady()) return route("poke-telegram", "unconfigured", "api-credential");
    const signal = readPokeSignal(dir);
    if (signal?.state === "limited") return route("poke-telegram", "limited", "api-response");
    if (signal?.state === "auth" || signal?.state === "unavailable")
      return route("poke-telegram", "unavailable", "api-response");
    if (browser.paused) return route("poke-telegram", "paused");
    const replyReady = browser.transport === "ego" ? egoPokePrivateReady(dir, now) : browserPokePrivateState(dir, now).ready;
    if (!replyReady) return route("poke-telegram", "unobserved", "private-reply-check");
    const age = now - Date.parse(signal?.at ?? "");
    if (signal?.state !== "accepted" || !(age >= 0 && age < 24 * 60 * 60_000))
      return route("poke-telegram", "unobserved", "api-response");
    return route("poke-telegram", "ready");
  };

  const cue = cueWebhookConfig(dir);
  return {
    Cue: cueWebhookPreferred(dir) ? route("cue-webhook", cue?.paused ? "paused" : "ready")
      : cueDesktopEnabled(dir) ? route("native-desktop", "unobserved", "Cue Windows · 대화 자동 확인")
      : androidTransportStatus(dir, "Cue", now),
    Pickle: androidTransportStatus(dir, "Pickle", now),
    Vooy: androidTransportStatus(dir, "Vooy", now),
    Dot: web("Dot"),
    Instinct: web("Instinct"),
    Poke: poke(),
  };
}
