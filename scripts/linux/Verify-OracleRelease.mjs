import {createHash} from 'node:crypto';
import {lstatSync, readFileSync, readdirSync, realpathSync} from 'node:fs';
import {isAbsolute, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export const releaseManifest = 'oracle-release.json';
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export function privateReleasePath(name) {
  const parts = name.split('/');
  return parts.some(p => ['.git', '.terraform', 'node_modules', '.next', '__pycache__', 'artifacts',
    '.oci', '.ssh', '.aws', '.azure', '.codex', 'connections', 'credentials', 'tokens', 'data'].includes(p)) ||
    parts.some(p => p.startsWith('.env') && !p.endsWith('.example')) ||
    /(?:\.tfstate(?:\..*)?|\.tfplan|\.tfvars(?:\.json)?|\.pem|\.key|\.pfx|\.xml)$/i.test(name) ||
    /(?:^|\/)(?:id_rsa|id_ed25519|\.npmrc|\.netrc|\.pypirc|\.git-credentials|install-profile\.json|active-release\.txt|server\.pid)$/.test(name);
}
export function releaseFiles(root) {
  const files = [];
  const walk = prefix => {
    for (const name of readdirSync(join(root, prefix)).sort()) {
      const relative = prefix ? prefix + '/' + name : name;
      if (relative === releaseManifest) continue;
      const full = join(root, relative), info = lstatSync(full);
      if (info.isSymbolicLink()) throw Error('Release contains a symbolic link: ' + relative);
      if (privateReleasePath(relative)) throw Error('Private or generated release input: ' + relative);
      if (info.isDirectory()) walk(relative);
      else if (info.isFile()) files.push(relative);
      else throw Error('Unexpected release entry: ' + relative);
    }
  };
  walk('');
  return files;
}
export function verifyRelease(root) {
  if (!isAbsolute(root) || realpathSync(root) !== resolve(root)) throw Error('Use the real absolute release directory.');
  const manifestPath = join(root, releaseManifest);
  if (lstatSync(manifestPath).isSymbolicLink()) throw Error('Release manifest cannot be a link.');
  const value = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (value.version !== 1 || value.target !== 'ubuntu-arm64' || !Array.isArray(value.files) || !value.files.length)
    throw Error('Invalid Oracle release manifest.');
  const names = value.files.map(f => f.path);
  if (new Set(names).size !== names.length || names.some(n => typeof n !== 'string' ||
      n.includes('\\') || n.startsWith('/') || n.split('/').some(p => !p || p === '.' || p === '..') || privateReleasePath(n)))
    throw Error('Invalid release paths.');
  const actual = releaseFiles(root).sort();
  if (JSON.stringify(actual) !== JSON.stringify([...names].sort())) throw Error('Release file list changed.');
  for (const file of value.files) {
    const bytes = readFileSync(join(root, file.path));
    if (file.bytes !== bytes.length || file.sha256 !== sha256(bytes)) throw Error('Release hash mismatch: ' + file.path);
  }
  if (value.sourceSHA256 !== sha256(JSON.stringify(value.files))) throw Error('Release manifest hash mismatch.');
  for (const required of ['dashboard/package-lock.json', 'scripts/linux/Prepare-OracleVM.sh',
    'scripts/linux/Install-AgentHub.sh', 'scripts/android/Install-OracleRedroid.sh'])
    if (!names.includes(required)) throw Error('Missing deployment component: ' + required);
  return {verified: true, target: value.target, sourceSHA256: value.sourceSHA256, files: names.length};
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw Error('Usage: node Verify-OracleRelease.mjs ABSOLUTE_FRESH_SOURCE_ROOT');
    console.log(JSON.stringify(verifyRelease(resolve(process.argv[2]))));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
