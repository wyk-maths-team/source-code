import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { normalizeAiUsage, extractUsageFromJsonBuffer, SseUsageTracker, recordAiProxyUsage, AI_USAGE_META_ID } from '../lib/ai-proxy.js';
test('normalizes DeepSeek token in/out and cache hit/miss usage', () => {
  assert.deepEqual(normalizeAiUsage({prompt_tokens:120,completion_tokens:30,total_tokens:150,prompt_cache_hit_tokens:80,prompt_cache_miss_tokens:40}), {promptTokens:120,completionTokens:30,totalTokens:150,cacheHitTokens:80,cacheMissTokens:40});
  assert.deepEqual(normalizeAiUsage({prompt_tokens:100,completion_tokens:10,prompt_tokens_details:{cached_tokens:64}}), {promptTokens:100,completionTokens:10,totalTokens:110,cacheHitTokens:64,cacheMissTokens:36});
  assert.equal(normalizeAiUsage(null), null);
});
test('extracts usage from non-stream JSON and split SSE chunks', () => {
  assert.deepEqual(extractUsageFromJsonBuffer(Buffer.from(JSON.stringify({choices:[],usage:{prompt_tokens:5,completion_tokens:2,total_tokens:7,prompt_cache_hit_tokens:1,prompt_cache_miss_tokens:4}}))), {promptTokens:5,completionTokens:2,totalTokens:7,cacheHitTokens:1,cacheMissTokens:4});
  const sse = 'data: {"choices":[{"delta":{"content":"hi"}}]}\n\n' + 'data: {"choices":[],"usage":{"prompt_tokens":40,"completion_tokens":9,"total_tokens":49,"prompt_cache_hit_tokens":32,"prompt_cache_miss_tokens":8}}\n\n' + 'data: [DONE]\n\n';
  const t = new SseUsageTracker(); const buf=Buffer.from(sse); for(const cut of [[0,17],[17,73],[73,134],[134,buf.length]]) { if(cut[1]>cut[0]) t.push(buf.subarray(cut[0],cut[1])); }
  assert.deepEqual(t.finish(), {promptTokens:40,completionTokens:9,totalTokens:49,cacheHitTokens:32,cacheMissTokens:8});
});
test('usage accounting issues one atomic $inc upsert with every counter', async () => {
  let captured=null; const fakeDb = { collection(name) { return { async updateOne(filter, update, opts) { captured = { name, filter, update, opts }; return { acknowledged: true }; } }; } };
  const ok=await recordAiProxyUsage(fakeDb,{usage:{promptTokens:40,completionTokens:9,totalTokens:49,cacheHitTokens:32,cacheMissTokens:8},statusCode:200,expectUsage:true,durationMs:123});
  assert.equal(ok,true); assert.equal(captured.name,'metadata'); assert.deepEqual(captured.filter,{_id:AI_USAGE_META_ID}); assert.equal(captured.opts.upsert,true);
  assert.deepEqual(captured.update.$inc,{requests:1,httpErrors:0,promptTokens:40,completionTokens:9,totalTokens:49,cacheHitTokens:32,cacheMissTokens:8,meteredResponses:1,responsesWithoutUsage:0});
  assert.ok(captured.update.$set.updatedAt instanceof Date);
});
test('/ai exposes official-style routes, enforces bearer key and forces stream usage', () => {
  const api=fs.readFileSync('api/ai.js','utf8'), cfg=JSON.parse(fs.readFileSync('vercel.json','utf8'));
  assert.match(api,/WYK_MATHS_API/); assert.match(api,/Authorization.*Bearer|Bearer.*upstreamKey/); assert.match(api,/include_usage: true/); assert.match(api,/recordAiProxyUsage/);
  assert.equal(cfg.functions['api/ai*'].maxDuration,300);
  assert.ok(cfg.rewrites.some(r=>r.source==='/ai'&&r.destination.startsWith('/api/ai')));
  assert.ok(cfg.rewrites.some(r=>r.source==='/ai/:path*'&&r.destination.startsWith('/api/ai')));
  assert.match(fs.readFileSync('tools/serve.mjs','utf8'),/app\.use\('\/ai'/);
});
test('mobile Problems delegate to desktop pages instead of rendering a separate mobile list', () => {
  const js=fs.readFileSync('mobile/script.js','utf8'); assert.match(js,/route\.name === 'problems'.*location\.replace\('\/problems'\)/); assert.match(js,/location\.replace\(pid \? '\/problems\/'/); assert.match(fs.readFileSync('mobile/sw.js','utf8'),/const VERSION = 'v8'/);
});