import { mkdirSync, readFileSync, unlinkSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {completeScreenPng} from "./screen-image";
import { androidPreview } from "./android-preview";
import { browserConfig } from "./browser-bridge";
import { invokeEgo, egoTaskBusy } from "./ego-bridge";
import { members } from "./kirio";

type Frame = { image: Buffer; at: string; source: string };
const host = globalThis as typeof globalThis & {
  serviceFrames?: Map<string, Frame>;
  screenCaptureBusy?: boolean;
};
export function cachedServiceScreen(dir: string, role: string) {
  if(!members.includes(role as (typeof members)[number]))return;
  const key=dir+":"+role, cached=host.serviceFrames?.get(key);
  if(cached && !(role==="Vooy" && cached.source!== "com.vooy.mobile") && !(role==="Poke" && cached.source!=="Poke Telegram 실제 대화"))return cached;
  try {
    const folder=join(dir,"screen-frames"),meta=JSON.parse(readFileSync(join(folder,role+".json"),"utf8"));
    if(role==="Vooy" && meta.source!=="com.vooy.mobile")return;
    if(role==="Poke" && meta.source!=="Poke Telegram 실제 대화")return;
    if(typeof meta.file!=="string"||!new RegExp("^"+role+"-[a-f0-9-]+\\.png$").test(meta.file)||typeof meta.at!=="string"||typeof meta.source!=="string")return;
    const frame:Frame={image:readFileSync(join(folder,meta.file)),at:meta.at,source:meta.source};
    if(!completeScreenPng(frame.image))return;
    (host.serviceFrames??=new Map()).set(key,frame);return frame;
  } catch {return; }
}
export async function captureServiceScreen(
  dir: string,
  role: string,
  activate = false,
) {
  if (!members.includes(role as (typeof members)[number]))
    throw Error("실제 서비스를 선택하세요.");
  if (host.screenCaptureBusy)
    throw Error("다른 실제 화면을 확인하고 있습니다.");
  host.screenCaptureBusy = true;
  try {
    let frame: Frame;
    if (["Cue", "Pickle", "Vooy"].includes(role)) {
      const result = await androidPreview(dir, role, undefined, activate);
      if (result.status !== 200) throw Error(result.detail);
      frame = {
        image: result.image,
        at: result.at,
        source: result.packageName,
      };
    } else {
      if (egoTaskBusy(dir))
        throw Error("실제 대화 전달 중 · 최근 화면을 유지합니다.");
      const config = browserConfig(dir);
      if (config.transport !== "ego" || !config.egoSpaceId)
        throw Error("ego의 기존 대화를 연결하세요.");
      const folder = join(dir, "screen-frames");
      mkdirSync(folder, { recursive: true });
      const path = join(folder, randomUUID() + ".png");
      try {
        await invokeEgo(dir, {
          spaceId: config.egoSpaceId,
          spaceName: config.egoSpaceName,
          bindings: config.bindings,
          action: "preview",
          role: role === "Poke" ? undefined : (role as "Dot" | "Instinct"),
          allowClaim: activate,
          screenshotPath: path.replaceAll("\\", "/"),
          ...(role === "Poke"
            ? {
                previewUrl: "https://web.telegram.org/k/#@interaction_poke_bot",
              }
            : {}),
        });
        frame = {
          image: readFileSync(path),
          at: new Date().toISOString(),
          source:
            role === "Poke"
              ? "Poke Telegram 실제 대화"
              : role === "Dot"
                ? "개인 Dot 웹"
                : "Instinct WhatsApp",
        };
      } finally {
        try {
          unlinkSync(path);
        } catch {}
      }
    }
    const folder=join(dir,"screen-frames");mkdirSync(folder,{recursive:true});
    const file=role+"-"+randomUUID()+".png",metaPath=join(folder,role+".json");
    let prior:string|undefined;try{prior=JSON.parse(readFileSync(metaPath,"utf8")).file;}catch{}
    writeFileSync(join(folder,file),frame.image);
    const temp=join(folder,randomUUID()+".json");writeFileSync(temp,JSON.stringify({file,at:frame.at,source:frame.source}));renameSync(temp,metaPath);
    if(prior&&/^[A-Za-z]+-[a-f0-9-]+\.png$/.test(prior))try{unlinkSync(join(folder,prior));}catch{}
    (host.serviceFrames ??= new Map()).set(dir + ":" + role, frame);
    return frame;
  } finally {
    host.screenCaptureBusy = false;
  }
}
