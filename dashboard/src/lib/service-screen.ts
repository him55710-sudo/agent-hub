import { mkdirSync, readFileSync, unlinkSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {completeScreenPng} from "./screen-image";
import { androidPreview, controlAndroidScreen, type AndroidSurface } from "./android-preview";
import { browserConfig } from "./browser-bridge";
import { invokeEgo, egoTaskBusy, egoUiBusy } from "./ego-bridge";
import { members } from "./kirio";
import type { EgoInput, EgoSurface } from "./ego-script";
import type { ScreenPointer } from "./screen-pointer";

type Frame = { image: Buffer; at: string; source: string; inputId?:string };
type Surface = {kind:"android";value:AndroidSurface} | {kind:"browser";value:EgoSurface};
type InputFrame = {id:string;at:number;surface:Surface;image:Buffer};
const inputLifetime = 20_000;
const inputFrames = new Map<string,InputFrame[]>();
const pendingScreens = new Map<string,Promise<Frame>>();
const isAndroid = (role:string):role is "Cue"|"Pickle"|"Vooy"=>["Cue","Pickle","Vooy"].includes(role);
function previewBinding(role:string):Pick<EgoInput,"role"|"previewUrl"> {
  return role==="Poke"
    ? {previewUrl:"https://web.telegram.org/k/#@interaction_poke_bot"}
    : {role:role as "Dot"|"Instinct"};
}
const host = globalThis as typeof globalThis & {
  serviceFrames?: Map<string, Frame>;
  screenCaptureBusy?: boolean;
  passiveScreenCapture?: boolean;
};
function registerInputFrame(dir:string,role:string,frame:Frame,surface:Surface) {
  const key=dir+":"+role, now=Date.now(), id=randomUUID();
  const recent=(inputFrames.get(key)||[]).filter(value=>now-value.at<inputLifetime).slice(-7);
  inputFrames.set(key,[...recent,{id,at:now,surface,image:frame.image}]);
  frame.inputId=id;
}

export async function controlServiceScreen(dir:string,role:string,id:string,pointer:ScreenPointer) {
  const frame=inputFrames.get(dir+":"+role)?.find(item=>item.id===id);
  if(!frame || Date.now()-frame.at>=inputLifetime)throw Error("화면이 오래됐습니다. 새 화면이 수신된 뒤 다시 시도하세요.");
  if(frame.surface.kind==="android"&&isAndroid(role)){
    await controlAndroidScreen(dir,role,frame.surface.value,frame.image,pointer);
    return;
  }
  if(frame.surface.kind!=="browser" || !["Dot","Instinct","Poke"].includes(role))throw Error("입력 대상 화면을 확인하세요.");
  if(host.screenCaptureBusy)throw Error("이 브라우저에서 다른 입력을 처리 중입니다.");
  const config=browserConfig(dir);
  if(config.transport!=="ego"||!config.egoSpaceId)throw Error("연결된 브라우저를 확인하세요.");
  host.screenCaptureBusy=true;
  try{
    const waitUntil=Math.min(Date.now()+6000,frame.at+inputLifetime);
    while(egoUiBusy(dir)&&Date.now()<waitUntil)await delay(120);
    if(egoUiBusy(dir))throw Error("기존 작업이 아직 화면을 사용 중입니다. 새 화면에서 다시 시도하세요.");
    if(Date.now()-frame.at>=inputLifetime)throw Error("화면이 오래됐습니다. 새 화면이 수신된 뒤 다시 시도하세요.");
    await invokeEgo(dir,{spaceId:config.egoSpaceId,spaceName:config.egoSpaceName,bindings:config.bindings,
      ...previewBinding(role),action:"pointer",existingOnly:true,surface:frame.surface.value,pointer});
  }finally{host.screenCaptureBusy=false;}
}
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
  const key=dir+":"+role;
  const current=pendingScreens.get(key);
  if(current){
    if(activate)throw Error("이 앱의 화면 갱신이 끝나면 다시 시도하세요.");
    return current;
  }
  const pending=captureFrame(dir,role,activate);
  pendingScreens.set(key,pending);
  try{return await pending;}finally{pendingScreens.delete(key);}
}

async function captureFrame(dir:string,role:string,activate:boolean) {
  if (!members.includes(role as (typeof members)[number]))
    throw Error("실제 서비스를 선택하세요.");
  const native = isAndroid(role);
  if(!native&&(host.screenCaptureBusy||host.passiveScreenCapture))
    throw Error("다른 실제 화면을 확인하고 있습니다.");
  if(!native){
    if(activate&&egoTaskBusy(dir))throw Error("실제 대화 전달 중 · 최근 화면을 유지합니다.");
    if(activate)host.screenCaptureBusy=true;
    else host.passiveScreenCapture=true;
  }
  try {
    let frame: Frame, surface:Surface|undefined;
    if (native) {
      const result = await androidPreview(dir, role, undefined, activate).catch((error:unknown)=>{
        if((error as {cmd?:string}).cmd)throw Error("BlueStacks의 로컬 ADB가 응답하지 않습니다. 마지막 화면을 유지합니다.");
        throw error;
      });
      if (result.status !== 200) throw Error(result.detail);
      frame = {
        image: result.image,
        at: result.at,
        source: result.packageName,
      };
      if(result.surface)surface={kind:"android",value:result.surface};
    } else {
      const config = browserConfig(dir);
      if (config.transport !== "ego" || !config.egoSpaceId)
        throw Error("ego의 기존 대화를 연결하세요.");
      const folder = join(dir, "screen-frames");
      mkdirSync(folder, { recursive: true });
      const path = join(folder, randomUUID() + ".png");
      try {
        const result=await invokeEgo(dir, {
          spaceId: config.egoSpaceId,
          spaceName: config.egoSpaceName,
          bindings: config.bindings,
          action: "preview",
          allowClaim: activate,
          existingOnly: !activate,
          screenshotPath: path.replaceAll("\\", "/"),
          ...previewBinding(role),
        });
        if(result.surface)surface={kind:"browser",value:result.surface};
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
    if (!completeScreenPng(frame.image))
      throw Error("실제 화면 이미지 수신이 중단됐습니다. 마지막 화면을 유지합니다.");
    if(surface)registerInputFrame(dir,role,frame,surface);
    const folder=join(dir,"screen-frames");mkdirSync(folder,{recursive:true});
    const file=role+"-"+randomUUID()+".png",metaPath=join(folder,role+".json");
    let prior:string|undefined;try{prior=JSON.parse(readFileSync(metaPath,"utf8")).file;}catch{}
    writeFileSync(join(folder,file),frame.image);
    const temp=join(folder,randomUUID()+".json");writeFileSync(temp,JSON.stringify({file,at:frame.at,source:frame.source}));renameSync(temp,metaPath);
    if(prior&&/^[A-Za-z]+-[a-f0-9-]+\.png$/.test(prior))try{unlinkSync(join(folder,prior));}catch{}
    (host.serviceFrames ??= new Map()).set(dir + ":" + role, frame);
    return frame;
  } finally {
    if(!native){
      if(activate)host.screenCaptureBusy=false;
      else host.passiveScreenCapture=false;
    }
  }
}
