#!/usr/bin/env node
// Import Book1 semantic textbook + its 221 worked examples into MongoDB.
// Usage: node scripts/import-book1.mjs [--apply]   (default: dry run)
import fs from 'node:fs';
import path from 'node:path';
import { MongoClient } from 'mongodb';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const APPLY = process.argv.includes('--apply');
function readEnv(file) { if (!fs.existsSync(file)) return {}; const out = {}; for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) { const t = line.trim(); if (!t || t.startsWith('#') || !t.includes('=')) continue; const i = t.indexOf('='); out[t.slice(0, i).trim()] = t.slice(i + 1).trim().replace(/^["']|["']$/g, ''); } return out; }
const env = { ...readEnv(path.join(ROOT, '.env')), ...readEnv(path.join(ROOT, '.env.local')), ...process.env };
if (!env.MONGODB_URI) throw new Error('MONGODB_URI missing');
const html = fs.readFileSync(path.join(ROOT, 'public/assets/course/book1.html'), 'utf8');
const sourceProblems = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/book1/problems.json'), 'utf8'));
const extracted = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/book1/extracted-problems.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/assets/course/book1-manifest.json'), 'utf8'));
const htmlPids = [...html.matchAll(/<div\b[^>]*\bid="(B\d+C\d+Q\d+)"/g)].map(m => m[1]);
const sourceIds = sourceProblems.map(p => p.id);
if (htmlPids.length !== 221 || new Set(htmlPids).size !== 221) throw new Error('Book HTML placeholder count is not 221 unique ids');
if (sourceIds.length !== 221 || new Set(sourceIds).size !== 221) throw new Error('problems.json count is not 221 unique ids');
if (htmlPids.some((id, i) => id !== sourceIds[i])) throw new Error('HTML placeholders and problems.json are not in the same order');
if (extracted.length !== 221 || extracted.some((p, i) => p.id !== sourceIds[i])) throw new Error('extracted-problems.json does not match source problem order');
if ((html.match(/assets\/figures\//g) || []).length) throw new Error('Book HTML still points at local figure files');
const cdnImages = (html.match(/src="https:\/\/cdn\.jsdelivr\.net\/gh\/wyk-math-team\/static@main\/images\/course\/book1\/figures\//g) || []).length;
if (cdnImages !== manifest.visibleFiguresInReader) throw new Error('Reader figure count mismatch: ' + cdnImages + ' vs manifest ' + manifest.visibleFiguresInReader);
const storedStatementFigures = extracted.reduce((n, p) => n + (p.statement.match(/images\/course\/book1\/figures\//g) || []).length, 0);
const hiddenSolutionFigures = extracted.reduce((n, p) => n + (p.ans.match(/images\/course\/book1\/figures\//g) || []).length, 0);
if (storedStatementFigures !== manifest.movedIntoProblems || hiddenSolutionFigures !== manifest.hiddenSolutionFigures || cdnImages + storedStatementFigures + hiddenSolutionFigures !== 341) throw new Error('Figure conservation check failed: ' + [cdnImages, storedStatementFigures, hiddenSolutionFigures].join('+'));
if (extracted.some(p => !p.ans || p.ans.includes('<script'))) throw new Error('Every worked example must carry a hidden solution');

const bodyMatch = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html);
if (!bodyMatch) throw new Error('Book HTML body missing');
const bodyHtml = bodyMatch[1].trim();
const TRACK = 'MO', ID = 'book1';
const now = new Date();
const chapterDifficulty = { 1: 2, 2: 3.5, 3: 4 };
const docs = extracted.map((ex, index) => {
  const p = sourceProblems[index];
  const m = /^B01C(\d{3})Q(\d+)$/.exec(p.id); if (!m) throw new Error('Unexpected id ' + p.id);
  const chapter = Number(m[1]);
  const hasExact = ex.exact !== '';
  return {
    id: ex.id, name: ex.name,
    statement: ex.statement,
    ans: ex.ans, // full worked solution (hidden from student API), including auxiliary figures
    exact: hasExact ? ex.exact : '',
    difficulty: chapterDifficulty[chapter] || 3,
    difficultyUpdatedAt: now, difficultyUpdatedBy: 'book1-import',
    tags: ['Geometry', 'Auxiliary Lines', 'Book1'],
    public: true, logic: '', FS: false, allowScript: false, solves: 0,
    hints: (ex.hints || p.hints || []).map((h, i) => ({ id: 'h' + (i + 1), content: String(h), price: 1000 })),
    postby: 'root', pb: 'root', source: 'book1', sourceOrder: index + 1,
    importedAt: now,
  };
});
const course = {
  track: TRACK, id: ID, topic: '神奇的几何辅助线', difficulty: 'challenging', format: 'book',
  book: { series: 'Book1', title: '神奇的几何辅助线', author: '周春荔', publisher: '电子工业出版社', edition: '2023年3月第1版', isbn: '978-7-121-45283-3', figures: 341, problems: 221 },
  content: bodyHtml, pids: htmlPids, pdf: null, source: 'data/book1', updatedAt: now,
};
console.log('Book1 import plan:', { track: TRACK, id: ID, htmlCharacters: bodyHtml.length, htmlProblems: htmlPids.length, problems: docs.length, withHiddenSolution: docs.filter(p => p.ans).length, withExactExpression: docs.filter(p => p.exact).length, hints: docs.reduce((n, p) => n + p.hints.length, 0), readerFigures: cdnImages, statementFigures: storedStatementFigures, hiddenSolutionFigures, totalFigures: 341 });
const client = new MongoClient(env.MONGODB_URI, { maxPoolSize: 2, serverSelectionTimeoutMS: 15000 });
await client.connect();
try {
  const db = client.db(env.MONGODB_DB || 'wyk_math');
  const existingProblems = await db.collection('problems').find({ id: { $in: sourceIds } }, { projection: { _id: 0, id: 1 } }).toArray();
  console.log('existing imported problem ids:', existingProblems.length);
  const oldCourse = await db.collection('courses').findOne({ track: TRACK, id: ID }, { projection: { _id: 1, updatedAt: 1 } });
  console.log('existing course:', oldCourse ? 'will be updated (content and metadata synchronized)' : 'will be created');
  if (!APPLY) { console.log('DRY RUN — rerun with --apply to write. No database changes made.'); process.exitCode = 0; }
  else {
    // Sync authored statement/ans/hints/figures on re-import while preserving progress and rating fields.
    // difficulty / solves / difficultyUpdated* are insert-only defaults: rerunning this importer must not
    // reset AI-rated (or later manually tuned) difficulty or student progress back to chapter defaults.
    const ops = docs.map(doc => {
      const { difficulty, difficultyUpdatedAt, difficultyUpdatedBy, solves, ...syncFields } = doc;
      return {
        updateOne: {
          filter: { id: doc.id },
          update: {
            $set: { ...syncFields, updatedAt: now },
            $setOnInsert: { createdAt: now, difficulty, difficultyUpdatedAt, difficultyUpdatedBy, solves },
          },
          upsert: true,
        },
      };
    });
    let insertedProblems = 0, modifiedProblems = 0;
    for (let i = 0; i < ops.length; i += 50) { const r = await db.collection('problems').bulkWrite(ops.slice(i, i + 50), { ordered: false }); insertedProblems += r.upsertedCount || 0; modifiedProblems += r.modifiedCount || 0; }
    const courseSet = { ...course }; delete courseSet.updatedAt;
    const cr = await db.collection('courses').updateOne({ track: TRACK, id: ID }, { $set: { ...courseSet, updatedAt: now }, $setOnInsert: { createdAt: now, createdBy: 'book1-import' } }, { upsert: true });
    await db.collection('metadata').updateOne({ _key: 'problemsVersion' }, { $set: { version: Date.now() } });
    const total = await db.collection('problems').countDocuments({ id: { $in: sourceIds } });
    const stored = await db.collection('problems').find({ id: { $in: sourceIds } }, { projection: { _id: 0, id: 1, hints: 1, ans: 1, exact: 1, statement: 1 } }).toArray();
    const hints = stored.reduce((n, p) => n + (Array.isArray(p.hints) ? p.hints.length : 0), 0);
    const withSolution = stored.filter(p => typeof p.ans === 'string' && p.ans.trim() !== '').length;
    const withExact = stored.filter(p => typeof p.exact === 'string' && p.exact.trim() !== '').length;
    const storedAnsFigures = stored.reduce((n, p) => n + (String(p.ans || '').match(/images\/course\/book1\/figures\//g) || []).length, 0);
    const storedStatementFigures = stored.reduce((n, p) => n + (String(p.statement || '').match(/images\/course\/book1\/figures\//g) || []).length, 0);
    const courseDoc = await db.collection('courses').findOne({ track: TRACK, id: ID }, { projection: { content: 1, format: 1 } });
    console.log('applied:', { insertedProblems, modifiedProblems, problemsPresent: total, hints, withSolution, withExact, storedAnsFigures, storedStatementFigures, courseFormat: courseDoc && courseDoc.format, courseMatched: cr.matchedCount, courseUpserted: cr.upsertedCount });
    if (total !== 221 || hints !== 374 || withSolution !== 221 || withExact !== 59 || storedAnsFigures !== manifest.hiddenSolutionFigures || storedStatementFigures !== manifest.movedIntoProblems || !courseDoc || courseDoc.format !== 'book' || courseDoc.content.includes('<div id="B01C001Q01"></div>') === false) throw new Error('Post-import verification mismatch');
    await db.collection('audit_logs').insertOne({ action: 'course_book1_import', details: { track: TRACK, id: ID, insertedProblems, problems: total, hints, figures: cdnImages }, operator: 'book1-import', level: 'info', timestamp: now }).catch(() => {});
    console.log('BOOK1_IMPORT_OK');
  }
} finally { await client.close(); }
