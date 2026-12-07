import sharp from "sharp";
import {androidBusy,androidDeviceConfig,androidLock,captureAndroid,waitAndroidChat,screenshotAndroid,androidWindows,androidScreenPointer,androidApps} from "./android-bridge";
import {visibleAndroidWindow,sameAndroidWindow,type AndroidWindow} from "./android-window";
import type {ScreenPointer} from "./screen-pointer";
export type PreviewDriver={focus:()=>Promise<string|undefined>;image:()=>Promise<Buffer>};
export type AndroidSurface={window:AndroidWindow; target:string; packageName:string};
export type PreviewResult={status:200;image:Buffer;packageName:string;at:string;surface?:AndroidSurface}|{status:409|429;detail:string};
const targetKey=(config:ReturnType<typeof androidDeviceConfig>)=>[config.runtime,config.serial].join(":");
const changed="앱 창이 가려졌거나 이동했습니다. 새로 수신된 화면에서 다시 시도하세요.";

async function captureWindow(dir:string,packageName:string,window:AndroidWindow){
  const screenshot=await screenshotAndroid(dir,2000);
  if(!sameAndroidWindow(window,visibleAndroidWindow(await androidWindows(dir),packageName)))throw Error(changed);
  const {left,top,right,bottom}=window;
  const image=sharp(screenshot);
  const {width,height}=await image.metadata();
  if(right>width||bottom>height)throw Error(changed);
  return image.extract({left,top,width:right-left,height:bottom-top}).png().toBuffer();
}

export async function androidPreview(dir:string,role:string,driver?:PreviewDriver,activate=false):Promise<PreviewResult>{
 if(!["Cue","Pickle","Vooy"].includes(role))return{status:409,detail:"이 서비스는 실제 웹 대화에서 확인하세요."};
 const agent=role as "Cue"|"Pickle"|"Vooy";
 const config=androidDeviceConfig(dir,agent),app=config.apps[agent];
 if(app?.package!==androidApps[agent])return{status:409,detail:"실제 앱 연결을 먼저 확인하세요."};
 // Preview must never queue behind a send or delay a user's request.
 if(androidBusy(dir,agent))return{status:429,detail:"다른 작업이 기기 연결을 사용 중입니다. 잠시 후 화면을 갱신합니다."};
 return androidLock(async()=>{
  if(activate && !driver){
    await captureAndroid(dir,role as "Cue"|"Pickle"|"Vooy");
    await waitAndroidChat(async()=>(await captureAndroid(dir)).nodes,app);
  }
  const unavailable={status:409 as const,detail:`BlueStacks에서 ${role} 앱의 창이 보이도록 배치해 주세요.`};
  if(driver){
    if(await driver.focus()!==app.package)return unavailable;
    const image=await driver.image();
    if(await driver.focus()!==app.package)return unavailable;
    return{status:200,image,packageName:app.package,at:new Date().toISOString()};
  }
  const window=visibleAndroidWindow(await androidWindows(dir),app.package);
  if(!window)return unavailable;
  const image=await captureWindow(dir,app.package,window);
  return{status:200,image,packageName:app.package,at:new Date().toISOString(),
    surface:{window,target:targetKey(config),packageName:app.package}};
 }, {dir,role:agent});
}

export async function controlAndroidScreen(
  dir:string,role:keyof typeof androidApps,surface:AndroidSurface,image:Buffer,pointer:ScreenPointer,
){
  if(androidBusy(dir,role))throw Error("이 앱에서 기존 작업을 진행 중입니다. 잠시 후 다시 시도하세요.");
  await androidLock(async()=>{
    const config=androidDeviceConfig(dir,role);
    const {window,packageName}=surface;
    if(targetKey(config)!==surface.target || config.apps[role]?.package!==packageName ||
       !sameAndroidWindow(window,visibleAndroidWindow(await androidWindows(dir),packageName)))throw Error(changed);
    const width=window.right-window.left,height=window.bottom-window.top;
    const x=Math.floor(pointer.x*width),y=Math.floor(pointer.y*height);
    const from:[number,number]=[window.left+x,window.top+y];
    if(pointer.kind==="tap"){
      const latest=await captureWindow(dir,packageName,window);
      const left=Math.max(0,x-12),top=Math.max(0,y-12);
      const patch={left,top,width:Math.min(width-left,25),height:Math.min(height-top,25)};
      const [before,after]=await Promise.all([image,latest].map(bytes=>sharp(bytes).extract(patch).raw().toBuffer()));
      if(!before.equals(after))throw Error("클릭할 부분이 바뀌었습니다. 새로 수신된 화면에서 다시 시도하세요.");
      await androidScreenPointer(dir,from);
      return;
    }
    const delta=pointer.delta!;
    const distance=Math.round(Math.sign(delta)*Math.min(Math.abs(delta),height*0.35));
    const end=Math.max(0,Math.min(height-1,y-distance));
    if(Math.abs(end-y)<8)throw Error("창 가운데에 커서를 두고 다시 스크롤하세요.");
    await androidScreenPointer(dir,from,[from[0],window.top+end]);
  },{dir,role});
}
