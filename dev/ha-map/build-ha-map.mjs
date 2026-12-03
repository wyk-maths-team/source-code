// tools/build-ha-map.mjs —— 把 HA 题目按技巧铺成 7 章 4 条主线
// 用法： node --env-file=.env tools/build-ha-map.mjs --dry
import fs from 'node:fs';
import path from 'node:path';

const DRY = process.argv.includes('--dry');
const DIR = 'C:/moj/data/ha-techniques/problems';
const DOMAINS = [
  { key: 'Number Theory', id: 'NT', label: 'NUMBER THEORY', y: 3 },
  { key: 'Algebra',       id: 'AL', label: 'ALGEBRA',       y: 7 },
  { key: 'Combinatorics', id: 'CO', label: 'COMBINATORICS', y: 11 },
  { key: 'Geometry',      id: 'GE', label: 'GEOMETRY',      y: 14 },
];
const PER_STELE = 6, STELES_PER_LINE = 21, PER_CHAPTER = 3, CHW = 18, T = 16;

const isNumeric = (a) => /^-?\d+(\.\d+)?$/.test(String(a ?? '').trim());
const last2 = (id) => Number(String(id).slice(2)) % 100;

const rows = [];
for (const f of fs.readdirSync(DIR)) {
  if (!f.endsWith('.json')) continue;
  let p; try { p = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { continue; }
  if (!isNumeric(p.answer)) continue;                        // 只收纯数字答案（也自动满足 17-21 规则）
  if (p.broken) continue;
  rows.push({ id: p.id, diff: Number(p.difficulty) || 0, domain: p.domain, techs: p.techniques || [], ans: String(p.answer) });
}

const byDomain = new Map();
for (const r of rows) {
  const d = DOMAINS.find(x => x.key === r.domain) || DOMAINS.find(x => x.id === 'AL');
  if (!byDomain.has(d.id)) byDomain.set(d.id, []);
  byDomain.get(d.id).push(r);
}

const plan = { lines: [], steles: [], links: [], problems: 0 };
for (const d of DOMAINS) {
  const list = (byDomain.get(d.id) || []).sort((a, b) => a.diff - b.diff || a.id.localeCompare(b.id));
  plan.problems += list.length;
  const nStele = Math.min(STELES_PER_LINE, Math.max(1, Math.ceil(list.length / PER_STELE)));
  const chunk = Math.ceil(list.length / nStele);
  const steles = [];
  for (let i = 0; i < nStele; i++) {
    const part = list.slice(i * chunk, (i + 1) * chunk);
    if (!part.length) continue;
    const ch = Math.min(6, Math.floor(i / PER_CHAPTER));
    const k = i % PER_CHAPTER;
    const techs = [...new Set(part.flatMap(p => p.techs))].slice(0, 2).join(' + ') || d.label;
    steles.push({
      id: d.id + (i + 1),
      x: ch * CHW + 2 + 6 * k,
      y: d.y,
      chapter: ch + 1,
      problems: part.map(p => p.id),
      solved: 0,
      description: techs + '  ·  difficulty ' + part[0].diff.toFixed(2) + '–' + part[part.length - 1].diff.toFixed(2),
      minDiff: part[0].diff,
      maxDiff: part[part.length - 1].diff,
    });
  }
  for (let i = 1; i < steles.length; i++) plan.links.push({ a: steles[i - 1].id, b: steles[i].id });
  plan.steles.push(...steles);
  plan.lines.push({ id: d.id, count: list.length, steles: steles.length, first: steles[0] });
}

// 校验
const ids = plan.steles.flatMap(s => s.problems);
const dupes = ids.length - new Set(ids).size;
const bad = [];
for (const line of plan.lines) {
  const st = plan.steles.filter(s => s.id.startsWith(line.id));
  for (let i = 1; i < st.length; i++) if (st[i].minDiff < st[i - 1].maxDiff) bad.push(line.id + ' #' + i);
}
const man = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
let minPair = Infinity;
for (let i = 0; i < plan.steles.length; i++)
  for (let j = i + 1; j < plan.steles.length; j++) {
    const d = man(plan.steles[i], plan.steles[j]);
    if (d < minPair) minPair = d;
  }
const linksBad = plan.links.filter(l => {
  const a = plan.steles.find(s => s.id === l.a), b = plan.steles.find(s => s.id === l.b);
  const d = man(a, b);
  return d < 3 || d > 8;
});

const summary = {
  problems: plan.problems,
  steles: plan.steles.length,
  links: plan.links.length,
  duplicateProblems: dupes,
  difficultyBreaks: bad,
  minPairDistance: minPair,
  badLinks: linksBad.length,
  perLine: plan.lines.map(l => ({ id: l.id, problems: l.count, steles: l.steles })),
  firstSteles: plan.lines.map(l => ({ id: l.first.id, x: l.first.x, y: l.first.y })),
};

if (DRY) {
  console.log(JSON.stringify(summary, null, 1));
  process.exit(0);
}
fs.writeFileSync('C:/moj/temp/ha-plan.json', JSON.stringify(plan, null, 1));
console.log(JSON.stringify(summary, null, 1));
