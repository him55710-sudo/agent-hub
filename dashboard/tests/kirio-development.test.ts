import assert from "node:assert/strict";
import test from "node:test";
import { parseDevelopmentFiles } from "../src/lib/kirio-development";
test("Codex output stays in unique project-relative files before publication", () => {
  const packet = (paths: string[]) =>
    JSON.stringify({
      summary: "built",
      files: paths.map((path) => ({ path, contents: "sample" })),
    });
  assert.equal(
    parseDevelopmentFiles(packet(["src/index.js", "spec/test.js"])).files
      .length,
    2,
  );
  for (const paths of [
    [],
    ["../x"],
    ["C:/x"],
    ["aux.txt"],
    ["a.js", "A.JS"],
    ["a", "a/test"],
    ["ok.js:run"],
  ])
    assert.throws(() => parseDevelopmentFiles(packet(paths)));
});
