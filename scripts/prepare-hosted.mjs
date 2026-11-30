import { copyFileSync, mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("../dashboard/", import.meta.url));
const target = mkdtempSync(join(tmpdir(), "autoss-hosted-"));
function copy(relative) {
  const destination = join(target, relative);
  mkdirSync(dirname(destination), { recursive: true });
  copyFileSync(join(source, relative), destination);
}
function tree(relative) {
  for (const entry of readdirSync(join(source,relative), {withFileTypes:true})) {
    const path = join(relative,entry.name);
    if (entry.isDirectory()) tree(path);
    else if (!entry.name.endsWith(".vcf")) copy(path);
  }
}
// Package application source and static UI assets. Local data and credentials stay outside this directory.
for (const relative of ["src", "public"]) tree(relative);
for (const file of ["package.json", "package-lock.json", "next-env.d.ts", "next.config.mjs", "postcss.config.mjs", "tailwind.config.ts", "tsconfig.json"]) copy(file);
console.log(target);