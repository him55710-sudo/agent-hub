import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";

const source = resolve("src");
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    const candidate = specifier.startsWith("@/")
      ? pathToFileURL(resolve(source, specifier.slice(2))).href
      : specifier.startsWith(".") && context.parentURL
        ? new URL(specifier, context.parentURL).href
        : undefined;
    if (candidate) {
      for (const extension of [".ts", ".mts", ".tsx"]) {
        const url = candidate + extension;
        if (existsSync(fileURLToPath(url))) return nextResolve(url, context);
      }
    }
    return nextResolve(specifier, context);
  },
});
