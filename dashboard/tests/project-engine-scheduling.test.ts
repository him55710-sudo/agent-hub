import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startProjectEngine } from '../src/lib/project-engine.ts';

test('engine startup returns before maintenance and leaves a rest interval after each completed tick', async () => {
  const dir=mkdtempSync(join(tmpdir(),'autoss-engine-scheduling-'));
  const previous=process.env.AGENT_HUB_OFFLINE_PREVIEW;
  delete process.env.AGENT_HUB_OFFLINE_PREVIEW;
  const shared=globalThis as typeof globalThis & {hubProjectEngine?:{timer:NodeJS.Timeout;lastSuccessfulTick?:number;failedTicks:number}};
  try {
    startProjectEngine(dir);
    const engine=shared.hubProjectEngine!;
    assert.ok(engine);
    assert.equal(engine.lastSuccessfulTick,undefined,'HTTP startup must not synchronously rebuild history');
    const deadline=Date.now()+10_000;
    while(!engine.lastSuccessfulTick && Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(engine.failedTicks,0);
    assert.ok(engine.lastSuccessfulTick,'first maintenance completes');
    const completed=engine.lastSuccessfulTick;
    await new Promise(resolve=>setTimeout(resolve,50));
    assert.equal(engine.lastSuccessfulTick,completed,'HTTP work gets a turn before the next maintenance pass');
    assert.equal(engine.timer.hasRef(),false);
  } finally {
    if(shared.hubProjectEngine) clearTimeout(shared.hubProjectEngine.timer);
    delete shared.hubProjectEngine;
    if(previous===undefined) delete process.env.AGENT_HUB_OFFLINE_PREVIEW;
    else process.env.AGENT_HUB_OFFLINE_PREVIEW=previous;
    rmSync(dir,{recursive:true,force:true});
  }
});
