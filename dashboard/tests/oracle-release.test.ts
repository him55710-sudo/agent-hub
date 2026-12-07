import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve,sep} from 'node:path';
import {pathToFileURL} from 'node:url';

const load=(name:string)=>import(pathToFileURL(resolve('../scripts/'+name+'.mjs')).href);
const {prepareOracleRelease}=await load('cloud/Prepare-OracleRelease');
const {verifyRelease,privateReleasePath}=await load('linux/Verify-OracleRelease');
const {checkBuild,stampBuild,buildFingerprint}=await load('linux/Release-Build');
const {assessOracleHost}=await load('linux/Check-OracleVM');
const {assessRuntime}=await load('linux/Verify-OracleRuntime');
function fixture(t:any){
 const base=mkdtempSync(join(tmpdir(),'oracle-release-test-')),source=join(base,'source');
 t.after(()=>{assert.ok(resolve(base).startsWith(resolve(tmpdir())+sep));assert.ok(base.includes('oracle-release-test-'));rmSync(base,{recursive:true,force:true});});
 const put=(name:string,body:string)=>{mkdirSync(dirname(join(source,name)),{recursive:true});writeFileSync(join(source,name),body);};
 for(const name of ['README.md','SETUP.md','WINDOWS.md'])put(name,'fixture\n');
 for(const name of ['bots','contests','docs','scripts','browser-extension','dashboard/src','dashboard/tests','dashboard/public'])mkdirSync(join(source,name),{recursive:true});
 for(const name of ['package.json','package-lock.json','next-env.d.ts','next.config.mjs','tsconfig.json','tailwind.config.ts','postcss.config.mjs'])put('dashboard/'+name,'{}\n');
 for(const name of ['linux/Prepare-OracleVM.sh','linux/Install-AgentHub.sh','android/Install-OracleRedroid.sh'])put('scripts/'+name,'#!/usr/bin/env bash\r\necho fixture\r\n');
 put('dashboard/src/runtime.ts','export const value=1;\n');
 return{base,source,put};
}
test('Oracle bundle excludes private state, local Terraform files and credentials and verifies its extracted bytes',t=>{
 const f=fixture(t);
 for(const name of ['scripts/cloud/oci-vm/.terraform/terraform.tfstate','scripts/cloud/oci-vm/kirio.tfvars',
  'scripts/cloud/oci-vm/local.tfplan','scripts/.npmrc','scripts/.oci/session','dashboard/src/data/private.json'])f.put(name,'MUST-NOT-SHIP');
 f.put('scripts/cloud/oci-vm/kirio.tfvars.example','public template');
 const result=prepareOracleRelease(f.source,join(f.base,'out'));
 assert.ok(result.files>5);assert.equal(result.nativeArmBuildVerified,false);
 const unpacked=join(f.base,'unpacked');mkdirSync(unpacked);execFileSync('tar',['-xzf',result.archive,'-C',unpacked]);
 const verified=verifyRelease(unpacked);assert.equal(verified.sourceSHA256,result.sourceSHA256);
 const manifest=JSON.parse(readFileSync(join(unpacked,'oracle-release.json'),'utf8'));
 assert.equal(manifest.stateIncluded,false);assert.equal(manifest.credentialsIncluded,false);
 assert.ok(manifest.files.some((x:any)=>x.path.endsWith('kirio.tfvars.example')));
 assert.ok(manifest.files.every((x:any)=>!privateReleasePath(x.path)));
 assert.doesNotMatch(readFileSync(join(unpacked,'scripts/linux/Prepare-OracleVM.sh'),'utf8'),/\r/);
 assert.doesNotMatch(JSON.stringify(manifest),/MUST-NOT-SHIP/);
 writeFileSync(join(unpacked,'dashboard/src/runtime.ts'),'tampered');assert.throws(()=>verifyRelease(unpacked),/hash mismatch/);
});
test('release verification rejects unexpected files, traversal and external directory links',t=>{
 const f=fixture(t),result=prepareOracleRelease(f.source,join(f.base,'out'));
 writeFileSync(join(result.directory,'unexpected.txt'),'not manifested');assert.throws(()=>verifyRelease(result.directory),/file list changed/);
 const file=join(result.directory,'oracle-release.json'),m=JSON.parse(readFileSync(file,'utf8'));
 m.files[0].path='../outside';writeFileSync(file,JSON.stringify(m));assert.throws(()=>verifyRelease(result.directory),/Invalid release paths/);
 const outside=join(f.base,'outside');mkdirSync(outside);writeFileSync(join(outside,'secret'),'not a source input');
 symlinkSync(outside,join(f.source,'scripts','external'),process.platform==='win32'?'junction':'dir');
 assert.throws(()=>prepareOracleRelease(f.source,join(f.base,'other-out')),/external links/);
 assert.throws(()=>prepareOracleRelease(f.source,join(f.source,'build')),/outside the shared/);
});

test('Windows deployment preview validates hashes without attempting SSH, including paths with spaces',
 {skip:process.platform!=='win32'},t=>{
 const f=fixture(t),archive=join(f.base,'fixture.tar.gz');
 writeFileSync(archive,'deployment preview fixture');
 const hash=createHash('sha256').update(readFileSync(archive)).digest('hex');
 writeFileSync(archive+'.sha256',hash+'  fixture.tar.gz\n');
 const keys=join(f.base,'key files');mkdirSync(keys);
 const key=join(keys,'key'),hosts=join(keys,'known_hosts');
 writeFileSync(key,'unused fixture key');writeFileSync(hosts,'unused fixture host');
 const args=['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',
  resolve('../scripts/cloud/Deploy-OracleRelease.ps1'),'-Archive',archive,'-VmAddress','192.0.2.20',
  '-IdentityFile',key,'-KnownHostsFile',hosts,'-WhatIf'];
 const output=execFileSync('powershell.exe',args,{encoding:'utf8',timeout:15000});
 assert.match(output,/What if:.*Upload verified source/);
 assert.doesNotMatch(output,/VM prepared/);
 // Exercise the exact native launcher without contacting SSH or a VM. Windows
 // PowerShell must preserve argv and send LF-only UTF-8, independent of PATHEXT.
 const quote=(value:string)=>"'"+value.replaceAll("'","''")+"'";
 const probe=join(f.base,'native-probe.cjs'),harness=join(f.base,'probe.ps1');
 writeFileSync(probe,"const fs=require('fs');console.log(JSON.stringify({args:process.argv.slice(2),stdin:fs.readFileSync(0,'utf8')}));\n");
 const nativeArgs=[probe,'two words','embedded "quote"','C:\\trailing\\',''];
 writeFileSync(harness,"$ErrorActionPreference='Stop'\n. "+args.slice(5).map(value=>value.startsWith('-')?value:quote(value)).join(' ')+'\n'+
  'Invoke-OracleTool '+quote(process.execPath)+' @('+nativeArgs.map(quote).join(',')+
  ') '+quote('Native fixture failed.')+' -InputText "one`r`ntwo`r`n"\n');
 const launched=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',harness],
  {encoding:'utf8',timeout:15000});
 const captured=JSON.parse(launched.trim().split(/\r?\n/).at(-1)!);
 assert.deepEqual(captured.args,nativeArgs.slice(1));
 assert.equal(captured.stdin,'one\ntwo\n\n');
 writeFileSync(archive,'tampered');
 assert.throws(()=>execFileSync('powershell.exe',args,{encoding:'utf8',timeout:15000,stdio:'pipe'}),
  /does not match its SHA-256/);
});
test('native build marker rejects Windows builds, stale source, a changed lockfile and the old empty marker',t=>{
 const f=fixture(t),next=join(f.source,'dashboard/.next');mkdirSync(next);writeFileSync(join(next,'BUILD_ID'),'build-fixture');
 const arm={platform:'linux',arch:'arm64',versions:{node:'24.22.3'}};
 writeFileSync(join(next,'agenthub-linux-arm64'),'');assert.equal(checkBuild(f.source,arm),false);
 assert.throws(()=>stampBuild(f.source,{...arm,platform:'win32'}),/Linux ARM64/);
 stampBuild(f.source,arm);assert.equal(checkBuild(f.source,arm),true);
 assert.equal(checkBuild(f.source,{...arm,versions:{node:'24.22.2'}}),false);
 const before=buildFingerprint(f.source);
 f.put('dashboard/src/runtime.ts','export const value=2;');assert.equal(checkBuild(f.source,arm),false);
 assert.throws(()=>stampBuild(f.source,arm,before),/changed while building/);
 stampBuild(f.source,arm);f.put('dashboard/package-lock.json','{"changed":true}');assert.equal(checkBuild(f.source,arm),false);
});
test('VM qualification distinguishes actual ARM capacity from a 1 GB controller or Windows preview',()=>{
 const full={platform:'linux',arch:'arm64',id:'ubuntu',version:'24.04',cpus:2,memoryBytes:12*1024**3,freeDiskBytes:30*1024**3};
 assert.equal(assessOracleHost(full).ready,true);
 for(const changed of [{memoryBytes:1024**3},{cpus:1},{arch:'x64'},{platform:'win32'},{freeDiskBytes:1024**3}])
  assert.equal(assessOracleHost({...full,...changed}).ready,false);
 assert.equal(assessOracleHost(full).pcIndependentCollaborationVerified,false);
});
test('runtime acceptance requires six new correlated returns, actual delegation and the final gathered answer',()=>{
 const ids=Array.from({length:8},(_,i)=>'00000000-0000-4000-8000-'+String(i+1).padStart(12,'0'));
 const roles=['Cue','Pickle','Vooy','Dot','Instinct','Poke'],at='2026-12-01T01:10:00Z';
 const session={id:ids[7],projectId:'new-team',at,participants:roles,coordination:{flow:'gather'}};
 const receipt=(role:string,id:string)=>({agent:role,requestId:id,providerMessageId:'provider-'+id,raw:'actual provider fixture',at,transport:role==='Poke'?'api-mcp':'android'});
 const root={id:ids[0],taskId:ids[0],from:'owner',to:'Cue',sessionId:session.id,projectId:session.projectId,
  delivery:'received',work:'done',answer:'Actual final six-row artifact fixture',receipt:receipt('Cue',ids[0])};
 const peers=roles.slice(1).map((role,i)=>({...root,id:ids[i+1],taskId:ids[i+1],parentTaskId:root.id,
  from:'Cue',to:role,type:'DELEGATE',receipt:receipt(role,ids[i+1])}));
 const final={...root,id:ids[6],from:'Hub',control:{kind:'team-results'},continuation:{waiting:[]},receipt:receipt('Cue',ids[6])};
 const health={ok:true,engine:{state:'running'},telegram:{enabled:true,groupBound:true},transports:Object.fromEntries(roles.map(r=>[r,{state:'ready'}]))};
 const host={platform:'linux',arch:'arm64',bootAt:Date.parse('2026-12-01T01:00:00Z')};
 const payload={health,session,messages:[root,...peers,final]};
 assert.equal(assessRuntime(payload,host).runtimeAcceptancePassed,true);
 assert.equal(assessRuntime(payload,host).pcIndependentExecutionVerified,false);
 assert.equal(assessRuntime(payload,{...host,platform:'win32'}).runtimeAcceptancePassed,false);
 assert.equal(assessRuntime({...payload,session:{...session,at:'2026-11-30T01:00:00Z'}},host).runtimeAcceptancePassed,false);
 assert.equal(assessRuntime({...payload,messages:payload.messages.filter(m=>m.to!=='Vooy')},host).runtimeAcceptancePassed,false);
 assert.equal(assessRuntime({...payload,messages:[root,...peers]},host).runtimeAcceptancePassed,false);
 assert.equal(assessRuntime({...payload,messages:payload.messages.map(m=>m.to==='Vooy'?{...m,receipt:{...m.receipt,requestId:ids[0]}}:m)},host).runtimeAcceptancePassed,false);
 assert.equal(assessRuntime({...payload,messages:payload.messages.map(m=>m.to==='Vooy'?{...m,delivery:'accepted'}:m)},host).runtimeAcceptancePassed,false);
});
