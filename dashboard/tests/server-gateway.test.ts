import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gatewayConfig} from '../src/lib/pc-gateway';
import {gatewayEndpoint,hostedGatewayStatus} from '../src/lib/hosted-gateway';
const {gatewayFiles}=await import(pathToFileURL(resolve('../scripts/linux/Configure-ServerGateway.mjs')).href);

test('the Linux gateway reads systemd credentials and does not require a Windows tunnel',()=>{
  const dir=mkdtempSync(join(tmpdir(),'autoss-server-'));
  const old={host:process.env.AGENT_HUB_EXECUTION_HOST,creds:process.env.CREDENTIALS_DIRECTORY,origin:process.env.AUTOSS_PUBLIC_ORIGIN};
  try {
    process.env.AGENT_HUB_EXECUTION_HOST='server';process.env.CREDENTIALS_DIRECTORY=dir;
    process.env.AUTOSS_PUBLIC_ORIGIN='https://autoss.example.com';
    writeFileSync(join(dir,'gateway-key'),'ab'.repeat(32)+'\n');
    assert.deepEqual(gatewayConfig(dir),{runtime:'server',key:'ab'.repeat(32),origin:'https://autoss.example.com'});
  } finally {
    for(const [key,value] of Object.entries({AGENT_HUB_EXECUTION_HOST:old.host,CREDENTIALS_DIRECTORY:old.creds,AUTOSS_PUBLIC_ORIGIN:old.origin}))
      if(value===undefined)delete process.env[key];else process.env[key]=value;
    rmSync(dir,{recursive:true,force:true});
  }
});
test('gateway signatures go only to the exact configured HTTPS server',()=>{
  assert.equal(gatewayEndpoint('https://worker.example.com','worker.example.com').hostname,'worker.example.com');
  assert.equal(gatewayEndpoint('https://example.devtunnels.ms').protocol,'https:');
  for(const url of ['http://worker.example.com','https://other.example.com','https://worker.example.com/rpc','https://user@worker.example.com','https://worker.example.com?key=unsafe'])
    assert.throws(()=>gatewayEndpoint(url,'worker.example.com'));
  const files=gatewayFiles('worker.example.com','https://autoss.example.com');
  assert.match(files.caddy,/reverse_proxy 127\.0\.0\.1:39218/);
  assert.match(files.caddy,/path \/health \/rpc/);
  assert.match(files.caddy,/respond 401/);
  assert.match(files.dropin,/LoadCredential=gateway-key:/);
  assert.throws(()=>gatewayFiles('worker.example.com\n:80','https://autoss.example.com'));
});
test('a PC health response cannot be presented as an independent server',async()=>{
  const keys=['AUTOSS_GATEWAY_URL','AUTOSS_GATEWAY_KEY','AUTOSS_GATEWAY_OWNER','AUTOSS_GATEWAY_RUNTIME'];
  const old=keys.map(key=>process.env[key]),fetcher=globalThis.fetch;
  try {
    process.env.AUTOSS_GATEWAY_URL='https://example.devtunnels.ms';process.env.AUTOSS_GATEWAY_KEY='ab'.repeat(32);
    process.env.AUTOSS_GATEWAY_OWNER='owner@example.com';process.env.AUTOSS_GATEWAY_RUNTIME='server';
    globalThis.fetch=async()=>Response.json({online:true,runtime:'pc'});
    assert.equal((await hostedGatewayStatus('owner@example.com')).online,false);
    globalThis.fetch=async()=>Response.json({online:true,runtime:'server'});
    assert.equal((await hostedGatewayStatus('owner@example.com')).online,true);
  } finally {globalThis.fetch=fetcher;keys.forEach((key,i)=>{if(old[i]===undefined)delete process.env[key];else process.env[key]=old[i];});}
});
