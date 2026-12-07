import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const root=fileURLToPath(new URL('../',import.meta.url));
const python=process.argv[2] ?? process.env.PYTHON ?? (process.platform==='win32'?'python':'python3');
const folder=execFileSync(process.execPath,[join(root,'scripts/prepare-portable.mjs')],{cwd:root,encoding:'utf8'}).trim();
const owned=relative(tmpdir(),folder);
if(isAbsolute(owned)||owned==='..'||owned.startsWith('..'+sep)||!basename(folder).startsWith('autoss-portable-'))throw Error('Unexpected personal installer location');
const output=join(root,'dashboard/public/downloads');
mkdirSync(output,{recursive:true});
copyFileSync(join(root,'scripts/studio-runner.mjs'),join(output,'studio-runner.mjs'));
copyFileSync(join(root,'docs/PORTABLE-SETUP.md'),join(output,'AUTOSS-SETUP.md'));
const runnerKit=mkdtempSync(join(tmpdir(),'autoss-runner-kit-'));
for(const [source,name] of [['scripts/windows/Manage-StudioRunner.ps1','Manage-StudioRunner.ps1'],['scripts/windows/StudioRunnerLauncher.cs','StudioRunnerLauncher.cs'],['scripts/studio-runner.mjs','studio-runner.mjs']])
 copyFileSync(join(root,source),join(runnerKit,name));
writeFileSync(join(runnerKit,'README.txt'),[
 'AUTOSS Studio background runner for Windows',
 'Extract this ZIP. Open PowerShell in the extracted folder.',
 'Connect: powershell -NoProfile -ExecutionPolicy Bypass -File .\\Manage-StudioRunner.ps1 -Action Connect',
 'Enter the connection code only at the secure prompt. Install Agent Hub or Node.js 24 first.',
 'Status: powershell -NoProfile -ExecutionPolicy Bypass -File .\\Manage-StudioRunner.ps1 -Action Status',
 'Disconnect: powershell -NoProfile -ExecutionPolicy Bypass -File .\\Manage-StudioRunner.ps1 -Action Disconnect -Id ID_FROM_STATUS',
 'Codes are encrypted for this Windows user and PC. Runs at sign-in without administrator privileges.',
 'Keep the PC awake and the selected service logged in. The runner does not run while the PC is off.',
 'For another Studio site, add -StudioUrl https://YOUR_STUDIO_HOST to Connect.',
].join('\r\n'));
execFileSync(python,['-c',[
 'import pathlib,sys,zipfile',
 'root=pathlib.Path(sys.argv[1]).resolve()',
 'with zipfile.ZipFile(sys.argv[2],"w",zipfile.ZIP_DEFLATED,compresslevel=9) as archive:',
 ' for path in sorted(root.rglob("*")):',
 '  if path.is_symlink(): raise RuntimeError("Unexpected installer symlink")',
 '  if path.is_file(): archive.write(path,path.relative_to(root).as_posix())',
 'with zipfile.ZipFile(sys.argv[2]) as archive:',
 ' if archive.testzip() is not None: raise RuntimeError("Installer ZIP verification failed")',
].join('\n'),folder,join(output,'autoss-hub-windows.zip')],{stdio:'inherit'});
execFileSync(python,['-c',[
 'import pathlib,sys,zipfile',
 'root=pathlib.Path(sys.argv[1]).resolve()',
 'with zipfile.ZipFile(sys.argv[2],"w",zipfile.ZIP_DEFLATED,compresslevel=9) as archive:',
 ' for path in sorted(root.iterdir()): archive.write(path,path.name)',
 'with zipfile.ZipFile(sys.argv[2]) as archive:',
 ' if archive.testzip() is not None: raise RuntimeError("Runner kit verification failed")',
].join('\n'),runnerKit,join(output,'autoss-runner-windows.zip')],{stdio:'inherit'});
const files=['studio-runner.mjs','AUTOSS-SETUP.md','autoss-hub-windows.zip','autoss-runner-windows.zip'].map(name=>{
 const bytes=readFileSync(join(output,name));
 return {name,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
});
writeFileSync(join(output,'manifest.json'),JSON.stringify({schema:1,preparedAt:new Date().toISOString(),files},null,2)+'\n');
console.log(JSON.stringify({output,files}));
