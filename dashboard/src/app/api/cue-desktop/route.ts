import {getConfig} from '@/lib/env';
import {cueDesktopConnection,connectCueDesktop} from '@/lib/cue-desktop';
import {jsonError} from '@/lib/http';
export const dynamic='force-dynamic';
export function GET(){
 const dir=getConfig().localDir;
 if(!dir)return jsonError('local','실행할 Hub를 연결해 주세요.',404);
 return Response.json(cueDesktopConnection(dir),{headers:{'Cache-Control':'no-store'}});
}
export async function POST(request:Request){
 const dir=getConfig().localDir,origin='http://127.0.0.1:'+(process.env.AGENT_HUB_LOCAL_PORT||39217);
 if(!dir||request.headers.get('origin')!==origin)return jsonError('origin','Hub 화면에서 Cue를 연결해 주세요.',403);
 const input=await request.json().catch(()=>null);
 if(input?.action!=='connect')return jsonError('action','연결 동작을 확인하세요.',400);
 try{return Response.json(await connectCueDesktop(dir));}
 catch(error){return jsonError('cue',(error as Error).message,409);}
}
