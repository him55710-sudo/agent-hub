import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";

const entries = [
  "bots", "contests", "docs", "scripts", "browser-extension", "README.md", "SETUP.md", "WINDOWS.md",
  "dashboard/src", "dashboard/public", "dashboard/package.json", "dashboard/package-lock.json",
  "dashboard/next.config.mjs", "dashboard/next-env.d.ts", "dashboard/tsconfig.json",
  "dashboard/tailwind.config.ts", "dashboard/postcss.config.mjs", "dashboard/.env.example",
];
const legacyRelease = "8950004a8d2e4650aed6f6fef7a0947b";
const args = process.argv.slice(2);
if (args.length !== 0 && args.length !== 2) throw Error("Usage: node Prepare-PhoenixSource.mjs [source-dir output.tar.gz]");
const release = args.length ? "current-source" : legacyRelease;
const hub = args.length ? undefined : join(process.env.LOCALAPPDATA, "Agent Hub");
const source = args.length ? resolve(args[0]) : join(hub, "releases", legacyRelease);
const output = args.length ? resolve(args[1]) : join(hub, "oci-phoenix", "autoss-phoenix-" + release + ".tar.gz");
if (!output.endsWith(".tar.gz")) throw Error("Use a .tar.gz output path");
if (!args.length && !existsSync(join(source, "dashboard/.next/BUILD_ID"))) throw Error("The verified release build is missing");

const manifestPath = args.length ? output + ".manifest.json" : join(dirname(output), "source-manifest.json");
const checksumPath = output + ".sha256";
if (args.length && [output, manifestPath, checksumPath].some(existsSync)) throw Error("Use a new artifact name");
mkdirSync(dirname(output), { recursive: true });
const scratchParent = resolve(tmpdir());
const stage = mkdtempSync(join(scratchParent, "agent-hub-oci-source-"));
const files = [];
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const unixPath = path => path.replaceAll("\\", "/");
const blockedDirectories = new Set([".git", ".next", ".terraform", ".oci", ".ssh", "node_modules", "__pycache__",
  "data", "tokens", "credentials", "secrets", "private", "artifacts"]);

function include(path) {
  const rel = unixPath(relative(source, path));
  if (rel === "dashboard/.env.example") return true;
  const components = rel.toLowerCase().split("/");
  const name = components.at(-1);
  return !components.some(part => blockedDirectories.has(part) || part === ".env" || part.startsWith(".env.")) &&
    !/\.(?:key|pem|pfx|p12|sqlite|sqlite3|db|log|pyc|exe)(?:-wal|-shm)?$/.test(name) &&
    !/\.(?:tfstate(?:\..*)?|tfplan|tfvars(?:\.json)?)$/.test(name) &&
    !/^(?:broker-connection|config-credentials|oci-session)\.json$/.test(name);
}

function collect(directory) {
  for (const name of readdirSync(directory).sort()) {
    const path = join(directory, name), info = lstatSync(path);
    if (info.isDirectory()) { collect(path); continue; }
    if (!info.isFile()) throw Error("Only source files are supported in the package");
    const bytes = readFileSync(path);
    files.push({ path: unixPath(relative(stage, path)), bytes: bytes.length, sha256: digest(bytes) });
  }
}

try {
  for (const entry of entries) {
    const input = join(source, entry);
    if (!existsSync(input)) throw Error("Missing source entry: " + entry);
    cpSync(input, join(stage, entry), { recursive: true, filter: path => {
      if (!include(path)) return false;
      if (lstatSync(path).isSymbolicLink()) throw Error("Deployment source cannot contain external links");
      return true;
    } });
  }
  collect(stage);
  const tar = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:/Windows", "System32/tar.exe") : "tar";
  const stagedArchive = stage + ".tar.gz";
  try {
    execFileSync(tar, ["-czf", stagedArchive, "-C", stage, "."], { windowsHide: true, stdio: "pipe" });
    const bytes = readFileSync(stagedArchive);
    const sha256 = digest(bytes);
    const manifest = { preparedAt: new Date().toISOString(), release, archive: basename(output), archiveBytes: bytes.length,
      archiveSHA256: sha256, fileCount: files.length, target: "Ubuntu 22.04/24.04 ARM64", kind: "source-build-kit",
      stateIncluded: false, credentialsIncluded: false, files };
    const flag = args.length ? "wx" : "w";
    writeFileSync(output, bytes, { flag });
    writeFileSync(checksumPath, sha256 + "  " + basename(output) + "\n", { flag });
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), { flag });
    console.log(JSON.stringify({ release, output, fileCount: files.length, bytes: bytes.length, sha256 }));
  } finally {
    rmSync(stagedArchive, { force: true });
  }
} finally {
  if (dirname(stage) === scratchParent && basename(stage).startsWith("agent-hub-oci-source-"))
    rmSync(stage, { recursive: true, force: true });
}
