import {test} from "node:test";
import assert from "node:assert/strict";
import {completeScreenPng} from "../src/lib/screen-image";

test("incomplete ADB streams cannot replace the last usable screenshot",()=>{
  const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0QAAAABJRU5ErkJggg==","base64");
  assert.equal(completeScreenPng(png),true);
  assert.equal(completeScreenPng(png.subarray(0,png.length-8)),false);
  assert.equal(completeScreenPng(Buffer.from("ADB connection closed")),false);
});
