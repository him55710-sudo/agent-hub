import {androidBusy,androidDeviceConfig,androidLock,captureAndroid,waitAndroidChat,currentAndroidPackage,screenshotAndroid} from "./android-bridge";
export type PreviewDriver={focus:()=>Promise<string|undefined>;image:()=>Promise<Buffer>};
export type PreviewResult={status:200;image:Buffer;packageName:string;at:string}|{status:409|429;detail:string};
export async function androidPreview(dir:string,role:string,driver?:PreviewDriver,activate=false):Promise<PreviewResult>{
 if(!["Cue","Pickle","Vooy"].includes(role))return{status:409,detail:"이 서비스는 실제 웹 대화에서 확인하세요."};
 const agent=role as "Cue"|"Pickle"|"Vooy";
 const config=androidDeviceConfig(dir,agent),app=config.apps[agent];
 if(!app?.package)return{status:409,detail:"실제 앱 연결을 먼저 확인하세요."};
 // Preview must never queue behind a send or delay a user's request.
 if(androidBusy(dir,agent))return{status:429,detail:"다른 작업이 기기 연결을 사용 중입니다. 잠시 후 화면을 갱신합니다."};
 return androidLock(async()=>{
  if(activate && !driver){
    await captureAndroid(dir,role as "Cue"|"Pickle"|"Vooy");
    await waitAndroidChat(async()=>(await captureAndroid(dir)).nodes,app);
  }
  const actual=driver??{focus:()=>currentAndroidPackage(dir,2000),image:()=>screenshotAndroid(dir,2000)};
  if(await actual.focus()!==app.package)return{status:409,detail:`BlueStacks에서 실제 ${role} 앱을 열어 주세요. 다른 앱 화면은 표시하지 않습니다.`};
  const image=await actual.image();
  if(await actual.focus()!==app.package)return{status:409,detail:"앱이 전환돼 이전 화면을 표시하지 않았습니다."};
  return{status:200,image,packageName:app.package,at:new Date().toISOString()};
 }, {dir,role:agent});
}
