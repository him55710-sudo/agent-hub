import test from "node:test";
import assert from "node:assert/strict";
import { allowedGoogleEmail, studioOrigin } from "../src/lib/hosted-access";
import { decodeHostedSnapshot, snapshotRoles } from "../src/lib/hosted-snapshot";

test("Studio canonical config is a safe origin and accepts local HTTP previews", () => {
  for (const invalid of ["invalid", "http://studio.example", "https://pass@studio.example", "https://studio.example/api", "https://studio.example/?x=1"])
    assert.equal(studioOrigin(invalid), undefined);
  assert.equal(studioOrigin("https://studio.example")?.origin, "https://studio.example");
  assert.equal(studioOrigin("http://127.0.0.1:39264")?.origin, "http://127.0.0.1:39264");
});

test("hosted allowlist is exact and case insensitive without widening aliases", () => {
  const before = process.env.AUTH_ALLOWED_EMAILS;
  try {
    process.env.AUTH_ALLOWED_EMAILS = " Owner@EXAMPLE.COM , friend@example.com ";
    assert.equal(allowedGoogleEmail("owner@example.com"), true);
    assert.equal(allowedGoogleEmail("owner+friend@example.com"), false);
    assert.equal(allowedGoogleEmail("owner@example.com.invalid"), false);
    assert.equal(allowedGoogleEmail(undefined), false);
  } finally {
    if (before === undefined) delete process.env.AUTH_ALLOWED_EMAILS;
    else process.env.AUTH_ALLOWED_EMAILS = before;
  }
});

test("hosted storage accepts only six roles and aggregate metrics, dropping nested private fields", () => {
  const snapshot = {
    schema: 1, at: new Date().toISOString(), email: "other@example.com",
    roles: snapshotRoles.map(role => ({ role, samples: 15, waitMinutes: 4, needsAttention: 1,
      hourly: Array.from({ length: 24 }, () => ({ requests: 1, replies: 1, body: "private data" })) })),
  };
  const clean = decodeHostedSnapshot(snapshot);
  assert.equal(clean?.roles.length, 6);
  assert.deepEqual(clean?.roles[0].hourly[0], { requests: 1, replies: 1 });
  assert.equal(Object.hasOwn(clean!, "email"), false);
  assert.equal(decodeHostedSnapshot({ ...snapshot, roles: [...snapshot.roles.slice(0,-1), snapshot.roles[0]] }), undefined);
  assert.equal(decodeHostedSnapshot({ ...snapshot, at: new Date(Date.now() + 600_000).toISOString() }), undefined);
  assert.equal(clean?.roles[0].periods,undefined);
  assert.equal(clean?.roles[0].openReplies,undefined);
  const periods=[{startHour:0,count:9,p90:15,waitMinutes:10,reply:"private data"},
    {startHour:6,count:6,p90:null,waitMinutes:null},{startHour:12,count:0,p90:null,waitMinutes:null},
    {startHour:18,count:0,p90:null,waitMinutes:null}];
  const withPeriods=(items:typeof periods)=>({...snapshot,roles:snapshot.roles.map(role=>({...role,periods:items}))});
  assert.deepEqual(decodeHostedSnapshot(withPeriods(periods))?.roles[0].periods?.[0],
    {startHour:0,count:9,p90:15,waitMinutes:10});
  assert.equal(decodeHostedSnapshot(withPeriods([{...periods[0],startHour:6},...periods.slice(1)])),undefined);
  assert.equal(decodeHostedSnapshot(withPeriods([{...periods[0],count:12},...periods.slice(1)])),undefined);

  const withWaiting = (total:number, countInFirstBand = 2) => ({...snapshot, roles:snapshot.roles.map(role=>({...role,
    openReplies:{count:total,deferTightening:true,body:"private data"},
    periods:periods.map((period,index)=>({...period,confirmedWaiting:index===0 ? countInFirstBand : 0})),
  }))});
  const waiting = decodeHostedSnapshot(withWaiting(2));
  assert.deepEqual(waiting?.roles[0].openReplies,{count:2,deferTightening:true});
  assert.deepEqual(waiting?.roles[0].periods?.[0],{startHour:0,count:9,p90:15,waitMinutes:10,confirmedWaiting:2});
  assert.equal(decodeHostedSnapshot(withWaiting(1)),undefined);
  assert.equal(decodeHostedSnapshot(withWaiting(2,-1)),undefined);
  assert.equal(decodeHostedSnapshot(withWaiting(0,0)),undefined);
});
