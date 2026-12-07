import {randomBytes} from 'node:crypto';
import {mkdirSync,lstatSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export function gatewayFiles(hostname,origin) {
  if(typeof hostname!=='string'||hostname.length>253||!hostname.includes('.')||
    !hostname.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)))throw Error('Use the public DNS hostname of this server.');
  const url=new URL(origin);
  if(url.protocol!=='https:'||url.username||url.password||url.port||url.search||url.hash||url.pathname!=='/')throw Error('Use the public HTTPS origin of autoss.');
  return {
    dropin:`[Service]\nEnvironment=AGENT_HUB_EXECUTION_HOST=server\nEnvironment=AUTOSS_PUBLIC_ORIGIN=${url.origin}\nLoadCredential=gateway-key:/etc/agent-hub/gateway-key\n`,
    caddy:`https://${hostname.toLowerCase()} {\n  @gateway {\n    method POST\n    path /health /rpc\n  }\n  handle @gateway {\n    reverse_proxy 127.0.0.1:39218\n  }\n  handle {\n    respond 401\n  }\n}\n`,
  };
}

function main() {
  if(process.platform!=='linux'||process.getuid?.()!==0)throw Error('Run on the destination Linux server with sudo.');
  const files=gatewayFiles(process.argv[2],process.argv[3]);
  const root='/etc/agent-hub', key=root+'/gateway-key';
  mkdirSync(root,{recursive:true,mode:0o700});
  const prior=lstatSync(key,{throwIfNoEntry:false});
  if(prior && (!prior.isFile()||prior.isSymbolicLink()||(prior.mode&0o077)!==0||!/^[a-f0-9]{64}$/.test(readFileSync(key,'utf8').trim())))
    throw Error('The existing gateway credential requires review.');
  if(!prior)writeFileSync(key,randomBytes(32).toString('hex')+'\n',{flag:'wx',mode:0o600});
  mkdirSync('/etc/systemd/system/agent-hub.service.d',{recursive:true});
  mkdirSync('/etc/caddy',{recursive:true});
  writeFileSync('/etc/systemd/system/agent-hub.service.d/server-gateway.conf',files.dropin,{mode:0o644});
  writeFileSync('/etc/caddy/autoss.Caddyfile',files.caddy,{mode:0o644});
  console.log('Gateway configuration prepared. The credential was retained on the server and was not printed.');
  console.log('GATEWAY_URL=https://'+process.argv[2].toLowerCase());
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{main();}catch(error){console.error(error.message);process.exitCode=1;}
}
