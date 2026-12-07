import { getConfig } from '@/lib/env';
import { readTaskArtifact } from '@/lib/task-ledger';
export const dynamic='force-dynamic';
export async function GET(request:Request){
  const dir=getConfig().localDir;if(!dir)return new Response(null,{status:404});
  const artifact=readTaskArtifact(dir,new URL(request.url).searchParams.get('id')||'');
  if(!artifact)return new Response(null,{status:404});
  return new Response(artifact.text,{headers:{'Content-Type':'text/markdown; charset=utf-8','Cache-Control':'no-store',
    'Content-Disposition':`attachment; filename="autoss-${artifact.agent}-${artifact.id.slice(0,12)}.md"`,
    'X-Content-SHA256':artifact.sha256}});
}
