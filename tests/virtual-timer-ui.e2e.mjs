// Focused E2E: localStorage deadline timer stored on /vc and auto-reloads another page when due.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { MongoClient } from 'mongodb';
import bcrypt from 'bcrypt';
import { chromium } from 'playwright';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = 4050 + Math.floor(Math.random() * 150);
const BASE = 'http://127.0.0.1:' + PORT;
const R = Math.random().toString(36).slice(2, 7);
const username = 'zvtmr' + R, problemId = 'ZVTM-' + R, contestId = 800000 + Math.floor(Math.random()*100000);
const PASS = 'Vtmr-' + R + '-Pass!';
const KEY = 'moj_virtual_timer_v1';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const mongo = new MongoClient(process.env.MONGODB_URI, { maxPoolSize: 2, serverSelectionTimeoutMS: 20000 });
await mongo.connect(); const db = mongo.db(process.env.MONGODB_DB || 'wyk_math');
let server, browser, passed = 0;
function ok(name, cond, detail) { if (!cond) { console.error('FAIL: ' + name + (detail !== undefined ? ' :: ' + JSON.stringify(detail).slice(0,400) : '')); throw new Error('assertion failed: ' + name); } passed++; console.log('PASS ' + name); }
try {
  const hash = await bcrypt.hash(PASS, 4);
  await db.collection('users').insertOne({ username, password: hash, role: 'student', displayName: 'Timer Student', schoolId: 'wyk', token: { global: 1000, daily: 30000, lastReset: new Date(Date.now()+8*3600000).toISOString().slice(0,10) }, tokenVersion: 0 });
  await db.collection('problems').insertOne({ id: problemId, name: 'Timer Problem', statement: '<p>Answer 7</p>', ans: '7', exact: '7', difficulty: 1, tags: ['timer-e2e'], public: true, logic: '', FS: false });
  await db.collection('virtual_contests').insertOne({ id: contestId, name: 'Timer E2E Contest', description: '', duration: 30, problems: [{ problemId, evalType: 'numeric' }], published: true, createdBy: 'e2e', createdAt: new Date(), updatedAt: new Date() });
  server = spawn(process.execPath, ['tools/serve.mjs', String(PORT)], { cwd: ROOT, env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs=''; server.stdout.on('data',d=>logs+=String(d)); server.stderr.on('data',d=>logs+=String(d));
  for (let i=0;i<100;i++){ try{ const r=await fetch(BASE+'/login.html'); if(r.status<500)break; }catch{} await sleep(200); }
  browser = await chromium.launch({ headless: true }); const ctx = await browser.newContext({ viewport:{width:1280,height:900} });
  const lr = await ctx.request.post(BASE+'/api/login',{data:{username,password:PASS}}); ok('student login',lr.ok(),lr.status());
  const page=await ctx.newPage(); page.setDefaultTimeout(30000); const errs=[]; page.on('pageerror',e=>errs.push(String(e)));
  await page.goto(BASE+'/vc/'+contestId,{waitUntil:'domcontentloaded'}); await page.waitForSelector('#vcStartBtn'); await page.click('#vcStartBtn'); await page.waitForSelector('.vc-answer');
  let stored=await page.evaluate(k=>localStorage.getItem(k),KEY); ok('starting VC arms localStorage timer',!!stored,stored);
  let entry=JSON.parse(stored); ok('timer identifies attempt/contest/deadline',entry.attemptId&&String(entry.contestId)===String(contestId)&&isFinite(entry.targetLocalAt),entry);
  ok('global timer API sees it armed',await page.evaluate(id=>window.MojVirtualTimer.isArmedFor(id),entry.attemptId));
  const attempt=await db.collection('virtual_attempts').findOne({contestId,username}); ok('attempt exists active',attempt&&attempt.status==='active',attempt&&attempt.status);
  // Shorten deadline server-side; navigating to home should rearm the same shared timer with fresh server clock.
  const newDeadline=new Date(Date.now()+3000); await db.collection('virtual_attempts').updateOne({_id:attempt._id},{$set:{deadlineAt:newDeadline}});
  await page.goto(BASE+'/index.html',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(k=>{try{const x=JSON.parse(localStorage.getItem(k));return x&&x.targetLocalAt-Date.now()<12000;}catch{return false;}},KEY,{timeout:15000});
  const homeEntry=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),KEY); const waitMs=homeEntry.targetLocalAt-Date.now();
  ok('home page stores same attempt deadline locally',homeEntry.attemptId===entry.attemptId && waitMs>500 && waitMs<10000,homeEntry);
  await page.evaluate(()=>{window.__vpHtmlMarker='alive';}); const start=Date.now();
  await page.waitForFunction(()=>window.__vpHtmlMarker===undefined,null,{timeout:15000,polling:100});
  const elapsed=Date.now()-start;
  ok('timer firing reloads home page automatically',elapsed>100&&elapsed<12000,elapsed);
  ok('timer record cleared after firing',(await page.evaluate(k=>localStorage.getItem(k),KEY))===null);
  let final=null; for(let i=0;i<30;i++){ final=await db.collection('virtual_attempts').findOne({_id:attempt._id}); if(final&&['finished','expired'].includes(final.status))break; await sleep(200); }
  ok('reload triggered server timeout finalization',final&&final.status==='expired'&&final.endReason==='timeout',final&&{status:final.status,endReason:final.endReason});
  ok('no page errors during timer flow',errs.length===0,errs);
  // Start again and confirm early Finish cancels the shared timer.
  await page.goto(BASE+'/vc/'+contestId,{waitUntil:'domcontentloaded'}); await page.waitForSelector('#vcStartBtn',{timeout:15000}); await page.click('#vcStartBtn'); await page.waitForSelector('.vc-answer');
  ok('new attempt re-arms timer',!!(await page.evaluate(k=>localStorage.getItem(k),KEY)));
  page.once('dialog',d=>d.accept()); await page.click('#vcFinishBtn'); await page.waitForSelector('#vcStartBtn',{timeout:20000});
  ok('manual finish clears timer',(await page.evaluate(k=>localStorage.getItem(k),KEY))===null);
  console.log('\nALL '+passed+' TIMER UI CHECKS PASSED');
} finally {
  try { if(browser) await browser.close(); } catch{}
  if(server){ server.kill(); await Promise.race([new Promise(r=>server.once('exit',r)),sleep(2000)]); }
  try {
    await db.collection('virtual_attempts').deleteMany({username}); await db.collection('submissions').deleteMany({username});
    await db.collection('virtual_contests').deleteOne({id:contestId}); await db.collection('problems').deleteOne({id:problemId}); await db.collection('users').deleteOne({username});
    await db.collection('userstats').deleteMany({username});
    console.log('cleanup done');
  } finally { await mongo.close(); }
}
