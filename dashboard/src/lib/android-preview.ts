import {androidBusy,androidConfig,androidLock,currentAndroidPackage,screenshotAndroid} from "./android-bridge";
export type PreviewDriver={focus:()=>Promise<string|undefined>;image:()=>Promise<Buffer>};
export type PreviewResult={status:200;image:Buffer;packageName:string;at:string}|{status:409|429;detail:string};
export async function androidPreview(dir:string,role:string,driver?:PreviewDriver):Promise<PreviewResult>{
 if(!["Cue","Pickle","Vooy"].includes(role))return{status:409,detail:"이 서비스는 실제 웹 대화에서 확인하세요."};
 const config=androidConfig(dir),app=config.apps[role as "Cue"|"Pickle"|"Vooy"];
 if(!app?.package)return{status:409,detail:"실제 앱 연결을 먼저 확인하세요."};
 // Preview must never queue behind a send or delay a user's request.
 if(androidBusy())return{status:429,detail:"앱에 요청을 전달하고 있습니다. 화면은 잠시 후 갱신됩니다."};
 return androidLock(async()=>{
  const actual=driver??{focus:()=>currentAndroidPackage(dir,2000),image:()=>screenshotAndroid(dir,2000)};
  if(await actual.focus()!==app.package)return{status:409,detail:`BlueStacks에서 실제 ${role} 앱을 열어 주세요. 다른 앱 화면은 표시하지 않습니다.`};
  const image=await actual.image();
  if(await actual.focus()!==app.package)return{status:409,detail:"앱이 전환돼 이전 화면을 표시하지 않았습니다."};
  return{status:200,image,packageName:app.package,at:new Date().toISOString()};
 });
}
