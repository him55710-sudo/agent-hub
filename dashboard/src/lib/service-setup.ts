import { androidDeviceConfig, androidJobs, isContextPart, verifyJobDevice } from "./android-bridge";
import { browserJobs, browserStatus } from "./browser-bridge";
import { cueWebhookConfig, cueWebhookJobs, cueWebhookPreferred } from "./cue-webhook";
import { sealed } from "./kirio";
import { pokeReady } from "./poke";
import { readRuns } from "./project-store";
import { readPokeSignal } from "./provider-status";
import {cueDesktopBinding,cueDesktopEnabled,cueDesktopConnection} from './cue-desktop';
import {readBus} from './agent-message-bus';

export type SetupRole = "Cue" | "Pickle" | "Vooy" | "Dot" | "Instinct" | "Poke";
type SetupRoute = "android" | "browser" | "cue-webhook" | "poke" | 'native-desktop';
type SetupState = "unconfigured" | "saved" | "ready" | "paused" | "attention" | "limited";
export type ServiceSetup = { role: SetupRole; route: SetupRoute; state: SetupState; receiptAt?: string };

function latest(times: (string | undefined)[], now: number) {
  const at = times.reduce((last, value) => {
    const time = Date.parse(value || "");
    return time <= now && time > last ? time : last;
  }, 0);
  return at > 0 ? new Date(at).toISOString() : undefined;
}

export function serviceSetup(dir: string, now = Date.now()): ServiceSetup[] {
  const runs = readRuns(dir);
  const privateSteps = new Set(runs.flatMap(run => run.stages.filter(step => sealed(run, step))
    .map(step => run.id + "/" + step.id)));
  const visible = (origin?: { runId: string; stepId?: string }) =>
    !origin || !privateSteps.has(origin.runId + "/" + origin.stepId);
  const appJobs = androidJobs(dir);
  const webJobs = browserJobs(dir);
  const browser = browserStatus(dir);
  const cue = cueWebhookConfig(dir);
  const poke = readPokeSignal(dir);
  const configuredPoke = pokeReady();

  const app = (role: "Cue" | "Pickle" | "Vooy"): ServiceSetup => {
    const config = androidDeviceConfig(dir, role), binding = config.apps[role];
    if (!binding?.input || !binding.send || !binding.response) return { role, route: "android", state: "unconfigured" };
    const receiptAt = latest(appJobs.filter(job => job.role === role && job.device && job.state === "reply" &&
      job.reply && !isContextPart(job.body) && visible(job.origin)).map(job => {
      try {
        verifyJobDevice(job, config);
        return Date.parse(job.replyAt || "") >= Date.parse(job.at) ? job.replyAt : undefined;
      } catch { return undefined; }
    }), now);
    return { role, route: "android", state: "saved", receiptAt };
  };
  const web = (role: "Dot" | "Instinct"): ServiceSetup => {
    const binding = browser.paired && browser.bindings[role];
    if (!binding) return { role, route: "browser", state: "unconfigured" };
    const receiptAt = latest(webJobs.filter(job => job.role === role && visible(job.origin) &&
      job.target === binding.url && job.state === "reply" && job.outgoing?.url === job.target &&
      job.reply?.url === job.target && Date.parse(job.reply.at) >= Date.parse(job.outgoing.at))
      .map(job => job.reply?.at), now);
    const state = browser.paused ? "paused" : browser.connected && browser.roles[role]?.ready ? "ready" : "attention";
    return { role, route: "browser", state, receiptAt };
  };
  const desktop=cueDesktopBinding(dir);
  const cueApp=app('Cue');
  const webhookPreferred = cueWebhookPreferred(dir);
  const desktopPreferred = !webhookPreferred && (cueDesktopEnabled(dir) ||
    (cueApp.state === 'unconfigured' && cueDesktopConnection(dir).available));
  const cueRow: ServiceSetup = desktopPreferred?{
    role:'Cue',route:'native-desktop',state:desktop?.target?'saved':'unconfigured',
    receiptAt:latest(readBus(dir).messages.filter(message=>message.to==='Cue'&&message.receipt?.transport==='native-desktop'&&
      message.receipt.target===desktop?.target&&message.receipt.requestId===message.id).map(message=>message.receipt?.at),now),
  }:cue && webhookPreferred ? {
    role: "Cue", route: "cue-webhook", state: cue.paused ? "paused" : "ready",
    receiptAt: latest(cueWebhookJobs(dir).filter(job => job.connectionId === cue.id && job.state === "reply" &&
      !!job.sentAt && job.reply?.requestId === job.id && visible(job.origin)).map(job => job.reply?.at), now),
  } : cueApp;
  const pokeState: SetupState = !configuredPoke ? "unconfigured" : poke?.state === "limited" ? "limited"
    : poke?.state === "auth" || poke?.state === "unavailable" ? "attention" : "saved";
  const pokeReceipts = runs.filter(run => run.mode === "connected").flatMap(run => run.stages.filter(step =>
    step.role === "Poke" && step.status === "done" && step.pokeDelivery === "accepted" &&
    step.pokeRequestId && !sealed(run, step)).map(step => step.messengerReply?.at ?? step.notionReply?.at));
  return [cueRow, app("Pickle"), app("Vooy"), web("Dot"), web("Instinct"),
    { role: "Poke", route: "poke", state: pokeState, receiptAt: configuredPoke ? latest(pokeReceipts, now) : undefined }];
}
