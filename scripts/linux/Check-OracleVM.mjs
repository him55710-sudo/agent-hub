import {cpus, totalmem} from 'node:os';
import {readFileSync, statfsSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export function assessOracleHost(facts) {
  const checks = [
    ['platform', facts.platform === 'linux' && facts.arch === 'arm64', 'Ubuntu ARM64 is required.'],
    ['os', facts.id === 'ubuntu' && ['22.04','24.04'].includes(facts.version), 'Use Ubuntu 22.04/24.04 LTS.'],
    ['cpu', facts.cpus >= 2, 'The full team targets 2 A1 OCPUs. Smaller allocations require a separate reduced-load evaluation.'],
    ['memory', facts.memoryBytes >= 10.5 * 1024 ** 3, 'The full team targets the 12 GB allocation; 1 GB/6 GB is not qualified.'],
    ['disk', facts.freeDiskBytes >= 25 * 1024 ** 3, 'Keep at least 25 GiB free for native builds, three Android data volumes and artifacts.'],
  ].map(([name, ok, detail]) => ({name, ok, detail}));
  return {ready:checks.every(c=>c.ok), checks, freeTierEligibility:'must verify against the actual OCI account inventory',
    pcIndependentCollaborationVerified:false};
}
export function inspectOracleHost(root='/opt/agent-hub') {
  const release = readFileSync('/etc/os-release','utf8');
  const value = key => release.match(new RegExp('^'+key+'="?([^"\\n]+)', 'm'))?.[1];
  const disk = statfsSync(root);
  return assessOracleHost({platform:process.platform, arch:process.arch, id:value('ID'), version:value('VERSION_ID'),
    cpus:cpus().length, memoryBytes:totalmem(), freeDiskBytes:disk.bavail*disk.bsize});
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const report = inspectOracleHost(process.argv[2]);
    console.log(JSON.stringify(report,null,2)); process.exitCode=report.ready?0:1;
  } catch (error) { console.error(error.message); process.exitCode=1; }
}
