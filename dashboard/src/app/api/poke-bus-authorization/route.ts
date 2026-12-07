import {getConfig} from '@/lib/env';
import {authorizePokeBus} from '@/lib/poke-bus-authorization';
export const dynamic='force-dynamic';
export async function POST(request:Request){
  const dir=getConfig().localDir;if(!dir)return new Response(null,{status:404});
  if(request.headers.get('origin')!==`http://127.0.0.1:${process.env.AGENT_HUB_LOCAL_PORT||39217}`)return new Response(null,{status:403});
  if(Number(request.headers.get('content-length'))>256000)return new Response(null,{status:413});
  try{return Response.json({allowed:authorizePokeBus(dir,await request.json())},{headers:{'Cache-Control':'no-store'}});}
  catch{return Response.json({allowed:false});}
}
