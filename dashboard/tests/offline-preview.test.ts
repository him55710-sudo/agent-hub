import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,readdirSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {callConnectedApp,connectedAppTools} from "../src/lib/codex-apps";
import {startProjectEngine} from "../src/lib/project-engine";
import {startAgentMessageRuntime} from "../src/lib/agent-message-runtime";
test("offline preview cannot discover live connectors or start project and peer workers",async()=>{
  const before=process.env.AGENT_HUB_OFFLINE_PREVIEW,dir=mkdtempSync(join(tmpdir(),"autoss-offline-preview-"));
  process.env.AGENT_HUB_OFFLINE_PREVIEW="1";
  try {
    assert.deepEqual(await connectedAppTools(),[]);
    await assert.rejects(callConnectedApp("notion.fetch",{id:"offline-fixture"}),/미리보기/);
    startProjectEngine(dir);startAgentMessageRuntime(dir);
    assert.deepEqual(readdirSync(dir),[]);
  }finally{
    if(before===undefined)delete process.env.AGENT_HUB_OFFLINE_PREVIEW;else process.env.AGENT_HUB_OFFLINE_PREVIEW=before;
    rmSync(dir,{recursive:true,force:true});
  }
});
