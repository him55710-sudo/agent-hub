import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { lstatSync, mkdtempSync, readdirSync, readFileSync, renameSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const requiredFiles = ["projects.json", "telegram-hub.json"];
const stateFiles = [...requiredFiles,
  "activity-journal.json", "agent-questions.json", "android-jobs.json", "bluestacks-conversations.json",
  "browser-bridge.json", "browser-conversations.json", "browser-jobs.json",
  "contest-desk.json", "contest-telegram.json", "context-checkpoints.json",
  "conversation-imports.json", "live-rooms.json", "mail-deliveries.json",
  "messenger-replies-Instinct.json", "messenger-replies-Poke.json",
  "notion-archive.json", "project-notion.json", "roundtable.json", "roundtable.previous.json",
  "source-rooms.json", "team-feed.json",
  "project-folders.json", "project-settings.json", "activity-notion.json", "android-notion.json",
  "agent-notion-pages.json", "context-checkpoint-index.json", "agent-notes.json",
  "agent-message-bus.json", "agent-work-ledger.sqlite",
  "browser-draft-recovery.json",
  "cue-desktop-jobs.json", "cue-webhook-jobs.json",
  "selected-agents.json",
];
const artifactId=/^(?:[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}|saved-[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}|mail-[a-f\d]{64})$/i;
const artifactName=name=>typeof name==='string' && name.split('/').length===3 && name.split('/')[0]==='final-work' &&
  artifactId.test(name.split('/')[1]) && ['record.json','content'].includes(name.split('/')[2]);
const allowedName=name=>stateFiles.includes(name)||artifactName(name);
const manifestName = "agent-hub-state.json";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const encode = value => Buffer.from(JSON.stringify(value) + "\n");
const telegramFields = [
  "enabled", "activeRole", "selections", "groups", "contestRoom", "generation",
  "username", "botId", "owner", "offset", "updated", "requests",
];

function readFile(directory, name, optional = false) {
  const path = join(directory, name);
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info && optional) return;
  if (!info?.isFile() || info.isSymbolicLink()) throw Error(`Expected a regular file for ${name}.`);
  return readFileSync(path);
}

function parse(bytes, name) {
  try { return JSON.parse(bytes.toString("utf8")); }
  catch { throw Error(`Could not read ${name} as JSON.`); }
}

function pick(object, keys) {
  return Object.fromEntries(keys.filter(key => Object.hasOwn(object, key)).map(key => [key, object[key]]));
}

function portableBindings(bindings) {
  return Object.fromEntries(["Dot", "Instinct"].flatMap(role => {
    const binding = bindings?.[role];
    return binding?.recipient === role && typeof binding.url === "string"
      ? [[role, { url: binding.url, recipient: role }]] : [];
  }));
}

function portableFile(name, bytes) {
  if(name==="agent-work-ledger.sqlite") {
    if(bytes.subarray(0,16).toString()!=="SQLite format 3\0")throw Error("Invalid task ledger file.");
    return bytes;
  }
  if(artifactName(name)&&name.endsWith('/content'))return bytes;
  const value = parse(bytes, name);
  if(artifactName(name) && (value?.id!==name.split('/')[1]||!['text','file','link'].includes(value.kind)))
    throw Error('Invalid final-work record.');
  if (name === "projects.json" && !Array.isArray(value)) throw Error("Invalid saved project list.");
  if (name === "telegram-hub.json") {
    if (!Number.isSafeInteger(value?.owner) || value.owner <= 0 || !Array.isArray(value.requests) ||
        (!Number.isSafeInteger(value.botId) && !value.username))
      throw Error("The existing Telegram bot must be paired to its owner before moving its state.");
    return encode(pick(value, telegramFields));
  }
  if (name === "browser-bridge.json") {
    const bindings = portableBindings(value?.bindings);
    const priorEgoBindings = portableBindings(value?.priorEgoBindings);
    return encode({
      ...(value?.transport === "ego" ? { transport: "ego" } : {}),
      bindings,
      paused: value?.paused === true,
      ...(Object.keys(priorEgoBindings).length ? { priorEgoBindings } : {}),
    });
  }
  return bytes;
}

export function readSourceState(directory) {
  const files = new Map();
  const ledger=join(directory,'agent-work-ledger.sqlite');
  if(lstatSync(ledger,{throwIfNoEntry:false})){
    const db=new DatabaseSync(ledger);
    try {
      const row=db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
      if(row.busy!==0)throw Error('Task ledger is still in use. Stop the Hub before exporting.');
    }finally{db.close();}
  }
  for (const name of stateFiles) {
    const bytes = readFile(directory, name, !requiredFiles.includes(name));
    if (bytes) files.set(name, portableFile(name, bytes));
  }
  const artifacts=join(directory,'final-work'),rootInfo=lstatSync(artifacts,{throwIfNoEntry:false});
  if(rootInfo) {
    if(!rootInfo.isDirectory()||rootInfo.isSymbolicLink())throw Error('Expected a regular final-work directory.');
    for(const id of readdirSync(artifacts).sort()) {
      if(id.startsWith('.write-'))continue;
      const info=lstatSync(join(artifacts,id));
      if(!artifactId.test(id)||!info.isDirectory()||info.isSymbolicLink())throw Error('Unexpected final-work entry.');
      const recordName='final-work/'+id+'/record.json';
      const record=readFile(directory,recordName),value=parse(record,recordName);
      if(value.id!==id||!['text','file','link'].includes(value.kind))throw Error('Invalid final-work record.');
      files.set(recordName,record);
      if(value.kind==='file') {
        const content=readFile(directory,'final-work/'+id+'/content');
        if(value.hash && value.hash!==hash(content))throw Error('Final-work file does not match its saved hash.');
        files.set('final-work/'+id+'/content',content);
      }
    }
  }
  return files;
}

function describe(files) {
  return Object.fromEntries([...files].map(([name, bytes]) => [name, hash(bytes)]));
}

function readBundle(directory) {
  const manifest = parse(readFile(directory, manifestName), manifestName);
  const names = Object.keys(manifest?.files ?? {});
  const actual=[];
  const walk=(path,prefix='')=>{
    for(const name of readdirSync(path)) {
      const full=join(path,name),rel=prefix+name,info=lstatSync(full);
      if(info.isSymbolicLink())throw Error('State bundles cannot contain symbolic links.');
      if(info.isDirectory()) {
        if(rel!=='final-work' && !(prefix==='final-work/'&&artifactId.test(name)))throw Error('Unexpected bundle directory.');
        walk(full,rel+'/');
      } else if(info.isFile())actual.push(rel);else throw Error('Unexpected bundle entry.');
    }
  };
  walk(directory);
  if (![1,2].includes(manifest?.version) || !requiredFiles.every(name => names.includes(name)) ||
      !names.every(name => allowedName(name) && (manifest.version===2||stateFiles.includes(name))) ||
      !actual.every(name => name === manifestName || names.includes(name)) ||
      !names.every(name=>actual.includes(name)))
    throw Error("The transfer directory does not match an Agent Hub state bundle.");
  const files=new Map(names.map(name => {
    const bytes = readFile(directory, name);
    if (manifest.files[name] !== hash(bytes) || !portableFile(name, bytes).equals(bytes))
      throw Error(`State verification failed for ${name}.`);
    return [name, bytes];
  }));
  for(const [name,bytes] of files)if(artifactName(name)) {
    if(name.endsWith('/record.json')) {
      const record=parse(bytes,name),content=files.get(name.replace(/record\.json$/,'content'));
      if(record.kind==='file'&&(!content||(record.hash&&record.hash!==hash(content))))throw Error('Final-work content verification failed.');
    } else if(!files.has(name.replace(/content$/,'record.json')))throw Error('Missing final-work record.');
  }
  return files;
}

function requireHubStopped(port) {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    socket.setTimeout(2000);
    socket.once("connect", () => {
      socket.destroy();
      reject(Error("Agent Hub is still listening. Stop its service and watchdog before the transfer."));
    });
    socket.once("timeout", () => {
      socket.destroy();
      reject(Error("Could not confirm that the local Hub is stopped."));
    });
    socket.once("error", error => {
      if (error.code === "ECONNREFUSED") resolve();
      else reject(Error("Could not confirm that the local Hub is stopped."));
    });
  });
}

export async function moveState(command, source, destination, port = 39217) {
  if (!["export", "import"].includes(command) || !source || !destination ||
      !isAbsolute(source) || !isAbsolute(destination))
    throw Error("Usage: node Move-HubState.mjs export|import ABSOLUTE_SOURCE NEW_ABSOLUTE_DESTINATION");
  const target = resolve(destination);
  const requireNewDestination = () => {
    if (lstatSync(target, { throwIfNoEntry: false })) throw Error("Transfer destination already exists.");
  };
  requireNewDestination();
  await requireHubStopped(port);

  const files = command === "export" ? readSourceState(source) : readBundle(source);
  const temporary = mkdtempSync(join(dirname(target), "." + basename(target) + "-"));
  try {
    if (command === "export") files.set(manifestName, encode({ version: 2, files: describe(files) }));
    for (const [name, bytes] of files) {
      mkdirSync(dirname(join(temporary,name)),{recursive:true,mode:0o700});
      writeFileSync(join(temporary, name), bytes, { flag: "wx", mode: 0o600 });
    }
    if (command === "export" && !readFileSync(join(temporary, manifestName)).equals(
      encode({ version: 2, files: describe(readSourceState(source)) })))
      throw Error("Saved state changed during the export. Confirm the original Hub is stopped.");
    await requireHubStopped(port);
    requireNewDestination();
    renameSync(temporary, target);
  } catch (error) {
    rmSync(temporary,{recursive:true,force:true});
    throw error;
  }
  return files.size - (command === "export" ? 1 : 0);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 5) throw Error("Usage: node Move-HubState.mjs export|import ABSOLUTE_SOURCE NEW_ABSOLUTE_DESTINATION");
    const files = await moveState(...process.argv.slice(2));
    console.log(`Agent Hub state transfer verified for ${files} files.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
