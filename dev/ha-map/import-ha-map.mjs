// tools/import-ha-map.mjs —— 把 temp/ha-plan.json 写进数据库
import fs from 'node:fs';

const BASE = process.env.BASE || 'http://127.0.0.1:3171';
const TOKEN = JSON.parse(fs.readFileSync('C:/moj/temp/tokens.json', 'utf8')).admin.token;
const plan = JSON.parse(fs.readFileSync('C:/moj/temp/ha-plan.json', 'utf8'));

async function call(action, body, method = 'POST') {
  const r = await fetch(BASE + '/api/game-db?action=' + action, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + TOKEN },
    body: body ? JSON.stringify(body) : undefined,
  });
  let d = null; try { d = await r.json(); } catch {}
  return { ok: r.ok, status: r.status, data: d || {} };
}

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const fails = [];

// 0) 先读现状
const st0 = await (await fetch(BASE + '/api/game-db?action=state', { headers: { Authorization: 'Bearer ' + TOKEN } })).json();
const existing = st0.steles || [];
log('existing steles:', existing.length, 'placed:', existing.filter(s => s.x !== null).length);

// 1) 让出旧石碑（不删除）
for (const s of existing.filter(s => s.x !== null)) {
  const r = await call('unplace', { id: s.id });
  if (!r.ok) fails.push('unplace ' + s.id + ' ' + JSON.stringify(r.data));
}
log('unplaced old steles');

// 2) 建石碑（已存在同名则跳过，只更新题目与描述）
for (const st of plan.steles) {
  const have = existing.find(e => e.id === st.id);
  if (have) {
    const r = await call('update', { id: st.id, problems: st.problems, description: st.description }, 'PATCH');
    if (!r.ok) fails.push('update ' + st.id + ' ' + JSON.stringify(r.data));
    continue;
  }
  const r = await call('create', { id: st.id, problems: st.problems, description: st.description });
  if (!r.ok) fails.push('create ' + st.id + ' ' + JSON.stringify(r.data));
}
log('steles created/updated:', plan.steles.length);

// 3) 放置（按线的顺序：先放每条线的第 1 座，保证首碑落在出生点）
const order = [];
for (const line of ['NT', 'AL', 'CO', 'GE']) {
  const own = plan.steles.filter(s => s.id.startsWith(line));
  order.push(own[0]);
}
order.push(...plan.steles.filter(s => !order.includes(s)));

for (const st of order) {
  const r = await call('place', { id: st.id, x: st.x, y: st.y });
  if (!r.ok) fails.push('place ' + st.id + ' (' + st.x + ',' + st.y + ') ' + JSON.stringify(r.data));
}
log('placed:', plan.steles.length);

// 4) 连线
for (const l of plan.links) {
  const r = await call('link', { a: l.a, b: l.b });
  if (!r.ok) fails.push('link ' + l.a + '->' + l.b + ' ' + JSON.stringify(r.data));
}
log('links:', plan.links.length);

// 5) 校验
const st1 = await (await fetch(BASE + '/api/game-db?action=state', { headers: { Authorization: 'Bearer ' + TOKEN } })).json();
const mine = (st1.steles || []).filter(s => /^(NT|AL|CO|GE)\d+$/.test(s.id));
const ids = mine.flatMap(s => s.problems || []);
const placedMine = mine.filter(s => s.x !== null).length;
const out = {
  steles: mine.length,
  placed: placedMine,
  links: (st1.links || []).length,
  problems: ids.length,
  uniqueProblems: new Set(ids).size,
  failures: fails.length,
  failSamples: fails.slice(0, 8),
};
log(JSON.stringify(out, null, 1));
