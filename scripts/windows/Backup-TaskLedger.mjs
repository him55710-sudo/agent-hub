// Node 24+. Online SQLite backup; never copy a live WAL database with a plain file copy.
import {DatabaseSync,backup} from 'node:sqlite';
import {existsSync,writeFileSync} from 'node:fs';
import {isAbsolute,join,resolve} from 'node:path';
const [dir,destination]=process.argv.slice(2);
if(!dir||!destination||!isAbsolute(dir)||!isAbsolute(destination)||existsSync(destination)||existsSync(destination+'.json'))throw Error('Provide the data directory and a NEW absolute snapshot filename.');
if(resolve(join(dir,'agent-work-ledger.sqlite'))===resolve(destination))throw Error('Snapshot must be separate from the live ledger.');
const db=new DatabaseSync(join(dir,'agent-work-ledger.sqlite'),{readOnly:true});
try{await backup(db,destination);}finally{db.close();}
const snapshot=new DatabaseSync(destination,{readOnly:true});
try{
  if(snapshot.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('Snapshot integrity check failed.');
  const state=snapshot.prepare('SELECT body FROM runtime_state WHERE id=1').get();
  if(!state)throw Error('Snapshot state is missing.');
  writeFileSync(destination+'.json',state.body,{flag:'wx',mode:0o600});
  console.log(JSON.stringify({snapshot:destination,jsonExport:destination+'.json',verified:true}));
}finally{snapshot.close();}
