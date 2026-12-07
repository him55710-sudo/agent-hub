import {execFileSync} from 'node:child_process';
import {existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {isAbsolute, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {privateReleasePath, releaseManifest, sha256, verifyRelease} from '../linux/Verify-OracleRelease.mjs';

const entries = ['README.md', 'SETUP.md', 'WINDOWS.md', 'bots', 'contests', 'docs', 'scripts',
  'browser-extension', 'dashboard/src', 'dashboard/tests', 'dashboard/public',
  'dashboard/package.json', 'dashboard/package-lock.json', 'dashboard/next-env.d.ts',
  'dashboard/next.config.mjs', 'dashboard/tsconfig.json', 'dashboard/tailwind.config.ts', 'dashboard/postcss.config.mjs'];

export function prepareOracleRelease(source, output, tar = 'tar') {
  source = resolve(source); output = resolve(output);
  if (output === source || output.startsWith(source + '/') || output.startsWith(source + '\\'))
    throw Error('Keep release output outside the shared source tree.');
  mkdirSync(output, {recursive:true});
  const sourceEntries = () => {
    const files = [];
    const walk = name => {
      if (privateReleasePath(name) || /(?:^|\/)\.gstack(?:\/|$)|\.(?:pyc|log)$/i.test(name)) return;
      const full = join(source, name), info = lstatSync(full);
      if (info.isSymbolicLink()) throw Error('Do not package external links: ' + name);
      if (info.isDirectory()) for (const child of readdirSync(full).sort()) walk(name + '/' + child);
      else if (info.isFile()) files.push(name);
    };
    for (const entry of [...entries,...['.gitattributes','.gitignore','dashboard/.gitignore','dashboard/.env.example']
      .filter(name=>existsSync(join(source,name)))]) {
      if (!existsSync(join(source, entry))) throw Error('Missing source component: ' + entry);
      walk(entry);
    }
    return files.sort();
  };
  const names = sourceEntries();
  const directory = mkdtempSync(join(output, 'oracle-release-'));
  const original = new Map(), files = [];
  for (const name of names) {
    const bytes = readFileSync(join(source, name)); original.set(name, sha256(bytes));
    // Windows checkouts must produce executable Bash/systemd input without CRLF.
    const portable = /\.(?:sh|service)$/i.test(name) ? Buffer.from(bytes.toString('utf8').replaceAll('\r\n', '\n')) : bytes;
    mkdirSync(resolve(directory, name, '..'), {recursive:true});
    writeFileSync(join(directory, name), portable, {mode:name.endsWith('.sh') ? 0o755 : 0o644, flag:'wx'});
    files.push({path:name, bytes:portable.length, sha256:sha256(portable)});
  }
  if (JSON.stringify(sourceEntries()) !== JSON.stringify(names) ||
      names.some(name => sha256(readFileSync(join(source, name))) !== original.get(name)))
    throw Error('The shared source changed during packaging. Snapshot retained; rebuild from a stable revision.');
  const manifest = {version:1, target:'ubuntu-arm64', node:'24.22.3', profile:'A1-2OCPU-12GB',
    createdAt:new Date().toISOString(), sourceSHA256:sha256(JSON.stringify(files)),
    nativeArmBuildVerified:false, liveProviderRepliesVerified:false, stateIncluded:false, credentialsIncluded:false, files};
  writeFileSync(join(directory, releaseManifest), JSON.stringify(manifest, null, 2) + '\n');
  verifyRelease(directory);
  const archive = join(output, 'autoss-oracle-arm64-' + manifest.sourceSHA256.slice(0,12) + '.tar.gz');
  if (existsSync(archive)) throw Error('That release archive already exists; choose a new output directory.');
  execFileSync(tar, ['-czf', archive, '-C', directory, '.'], {windowsHide:true, timeout:120_000, stdio:'pipe'});
  const checksum = sha256(readFileSync(archive));
  writeFileSync(archive + '.sha256', checksum + '  ' + archive.split(/[\\/]/).at(-1) + '\n');
  const result = {directory, archive, sha256:checksum, bytes:lstatSync(archive).size,
    sourceSHA256:manifest.sourceSHA256, files:files.length, nativeArmBuildVerified:false};
  writeFileSync(join(output, 'build-result.json'), JSON.stringify(result, null, 2) + '\n');
  return result;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 2 || !args.every(isAbsolute)) throw Error('Usage: node Prepare-OracleRelease.mjs ABSOLUTE_SOURCE NEW_OUTPUT_DIRECTORY');
    console.log(JSON.stringify(prepareOracleRelease(...args)));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
