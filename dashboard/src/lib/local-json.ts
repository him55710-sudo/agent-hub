import {readFileSync,statSync} from "node:fs";
// Cache serialized bytes, not mutable records. Atomic file replacement invalidates
// immediately, and every reader receives its own parsed object.
const cache=new Map<string,{signature:string;text:string}>();
let chars=0;
const limit=32*1024*1024;
export function readLocalJson<T>(path:string,fallback:T):T{
 try{
  const stat=statSync(path,{bigint:true});
  const signature=[stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(":");
  const existing=cache.get(path);
  if(existing?.signature===signature)return JSON.parse(existing.text);
  const text=readFileSync(path,"utf8");
  const value=JSON.parse(text);
  if(existing){chars-=existing.text.length;cache.delete(path);}
  if(text.length<=limit){
   while(cache.size && (chars+text.length>limit||cache.size>=64)){const key=cache.keys().next().value!;chars-=cache.get(key)!.text.length;cache.delete(key);}
   cache.set(path,{signature,text});chars+=text.length;
  }
  return value;
 }catch(error){
  if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;
  const old=cache.get(path);if(old){chars-=old.text.length;cache.delete(path);}
  return fallback;
 }
}
