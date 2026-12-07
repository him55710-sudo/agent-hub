import {createHash} from 'node:crypto';
import {lstatSync, readFileSync, readdirSync, renameSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export const nodeVersion = '24.22.3';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const roots = ['dashboard/src', 'dashboard/public'];
const config = ['package.json', 'package-lock.json', 'next.config.mjs', 'tsconfig.json',
  'tailwind.config.ts', 'postcss.config.mjs'];
export function buildFingerprint(root) {
  const files = config.map(name => 'dashboard/' + name);
  function walk(relative) {
    const full = join(root, relative), info = lstatSync(full);
    if (info.isSymbolicLink()) throw Error('Build input cannot be a symbolic link: ' + relative);
    if (info.isDirectory()) for (const name of readdirSync(full).sort()) walk(relative + '/' + name);
    else if (info.isFile()) files.push(relative);
    else throw Error('Unexpected build input: ' + relative);
  }
  roots.forEach(walk);
  return hash(JSON.stringify(files.sort().map(name => [name, hash(readFileSync(join(root, name)))])));
}
export function checkBuild(root, host = process) {
  try {
    const marker = JSON.parse(readFileSync(join(root, 'dashboard/.next/agenthub-linux-arm64'), 'utf8'));
    const buildId = readFileSync(join(root, 'dashboard/.next/BUILD_ID'), 'utf8').trim();
    return marker.version === 1 && marker.platform === 'linux' && marker.arch === 'arm64' &&
      host.platform === 'linux' && host.arch === 'arm64' && host.versions.node === nodeVersion &&
      marker.node === nodeVersion && marker.buildId === buildId && !!buildId &&
      marker.sourceSHA256 === buildFingerprint(root);
  } catch { return false; }
}
export function stampBuild(root, host = process, expectedFingerprint) {
  if (host.platform !== 'linux' || host.arch !== 'arm64' || host.versions.node !== nodeVersion)
    throw Error('Build and stamp on Linux ARM64 with Node.js ' + nodeVersion + '.');
  const buildId = readFileSync(join(root, 'dashboard/.next/BUILD_ID'), 'utf8').trim();
  if (!buildId) throw Error('A successful Next.js build is required.');
  const fingerprint = buildFingerprint(root);
  if (expectedFingerprint !== undefined && expectedFingerprint !== fingerprint)
    throw Error('Build inputs changed while building; rebuild the stable snapshot.');
  const marker = {version: 1, platform: host.platform, arch: host.arch, node: host.versions.node,
    buildId, sourceSHA256: fingerprint};
  const target = join(root, 'dashboard/.next/agenthub-linux-arm64');
  writeFileSync(target + '.new', JSON.stringify(marker) + '\n', {mode: 0o644});
  renameSync(target + '.new', target);
  return marker;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [action, root, expected] = process.argv.slice(2);
    if (!['check', 'stamp', 'fingerprint'].includes(action) || !root ||
        process.argv.length !== (action === 'stamp' ? 5 : 4) ||
        action === 'stamp' && !/^[a-f\d]{64}$/.test(expected ?? ''))
      throw Error('Usage: node Release-Build.mjs check|fingerprint ROOT, or stamp ROOT EXPECTED_SOURCE_SHA256');
    if (action === 'check') process.exitCode = checkBuild(resolve(root)) ? 0 : 1;
    else if (action === 'fingerprint') console.log(buildFingerprint(resolve(root)));
    else console.log(JSON.stringify(stampBuild(resolve(root), process, expected)));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
