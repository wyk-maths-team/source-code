// lib/gen-job.js —— 试卷生成任务的持久化（跨 serverless 实例可读）
//
// 为什么用 DB 而不是内存 Map：Vercel 每次请求可能落在不同实例，内存对不上；
// 而且函数返回后实例可能被冻结，任务状态必须落在外面。
//
// 文档形状：
// {
//   _id: jobId, status: 'queued'|'running'|'done'|'error',
//   progress: { stage, pc, done, batches, ... },
//   paper, usage, warnings, error,
//   request, cacheKey, createdBy, createdAt, updatedAt, finishedAt
// }
import crypto from 'crypto';

export const JOBS = 'genjobs';

export function newJobId() {
  return crypto.randomBytes(10).toString('hex');
}

export async function createJob(db, { request, cacheKey, createdBy }) {
  const now = new Date();
  const doc = {
    _id: newJobId(),
    status: 'queued',
    progress: { stage: 'queued', pc: 0 },
    paper: null,
    usage: null,
    warnings: [],
    error: null,
    request: request || null,
    cacheKey: cacheKey || null,
    createdBy: createdBy || null,
    createdAt: now,
    updatedAt: now,
    finishedAt: null,
  };
  await db.collection(JOBS).insertOne(doc);
  return doc._id;
}

export async function getJob(db, id) {
  return db.collection(JOBS).findOne({ _id: String(id) });
}

export async function patchJob(db, id, patch) {
  await db.collection(JOBS).updateOne(
    { _id: String(id) },
    { $set: { ...patch, updatedAt: new Date() } }
  );
}

export async function setProgress(db, id, progress) {
  await db.collection(JOBS).updateOne(
    { _id: String(id) },
    { $set: { progress, updatedAt: new Date() } }
  );
}

export async function finishJob(db, id, { paper, solutions, usage, warnings }) {
  await db.collection(JOBS).updateOne(
    { _id: String(id) },
    {
      $set: {
        status: 'done',
        paper: paper || null,
        solutions: solutions || null,
        usage, warnings: warnings || [],
        finishedAt: new Date(), updatedAt: new Date(),
        progress: { stage: 'done', pc: 100 },
      },
    }
  );
}

export async function failJob(db, id, message) {
  await db.collection(JOBS).updateOne(
    { _id: String(id) },
    {
      $set: {
        status: 'error', error: String(message || 'failed').slice(0, 400),
        finishedAt: new Date(), updatedAt: new Date(),
      },
    }
  );
}

/** 舊任務清掉，避免集合無限長大（cron 可調用） */
export async function pruneJobs(db, olderThanMs = 7 * 24 * 3600 * 1000) {
  const cutoff = new Date(Date.now() - olderThanMs);
  const r = await db.collection(JOBS).deleteMany({ createdAt: { $lt: cutoff } });
  return r.deletedCount || 0;
}
