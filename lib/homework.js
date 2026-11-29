// lib/homework.js
//
// 强制功课：管理员指定一批学生和一批题目，替每个人押一笔 token。
//
// 经济模型（全部在这一个文件里，别在别处再写一遍）：
//
//   创建   管理员付 deposit × 学生数，整笔从 token 里扣掉，记为 pooled
//   完成   学生做完列表里所有题     → 该学生的 deposit 从 pooled 转给他
//   放弃   学生主动放弃             → 学生自己付 deposit 抵消，这笔钱**湮灭**
//                                     同时 pooled 里那份额度退回给管理员
//   超时   dueAt 之后仍是 pending   → 按放弃处理
//
// 「湮灭」就是单纯的减法：从学生身上扣掉的 token 不转给任何人，
// token.global 只减不增。这是回收通胀的唯一出口，别手滑改成转账。
//
// 为什么管理员要预付：押金是承诺。不预付的话学生完成了他拿什么付？
// 预付之后，管理员看到的「净支出」正好等于完成人数 × deposit。

import crypto from 'node:crypto';
import { consumeTokens, getTokenBalance } from './token.js';

const HW_PREFIX = 'hw_';

export function genHwid() {
  return HW_PREFIX + crypto.randomBytes(5).toString('hex');
}

/** 学生的押金从这里扣：先 daily 再 global，和站内其他扣费一致 */
async function charge(db, username, amount) {
  return consumeTokens(db, username, amount);
}

/** 给某人加 token，直接进 global —— 押金不是赚来的，不该占每日额度 */
async function credit(db, username, amount) {
  if (!(amount > 0)) return;
  await db.collection('users').updateOne(
    { username },
    { $inc: { 'token.global': amount } }
  );
}

/**
 * 布置一次功课。
 *
 * @param {object} opts
 * @param {string}  opts.title
 * @param {string[]} opts.problemIds
 * @param {string[]} opts.usernames
 * @param {number}  opts.deposit       每人押金
 * @param {Date}    opts.dueAt
 * @param {string}  opts.createdBy
 */
export async function createHomework(db, opts) {
  const title = String(opts.title || '').trim().slice(0, 80);
  const problemIds = [...new Set((opts.problemIds || []).map((x) => String(x || '').trim()).filter(Boolean))];
  const usernames = [...new Set((opts.usernames || []).map((x) => String(x || '').trim()).filter(Boolean))];
  const deposit = Math.round(Number(opts.deposit) || 0);
  const dueAt = opts.dueAt instanceof Date ? opts.dueAt : new Date(opts.dueAt);

  if (!title) throw new Error('Give the assignment a title');
  if (!problemIds.length) throw new Error('Pick at least one problem');
  if (!usernames.length) throw new Error('Pick at least one student');
  if (deposit <= 0) throw new Error('Deposit must be positive');
  if (!Number.isFinite(dueAt.getTime())) throw new Error('Pick a due date');
  if (dueAt.getTime() <= Date.now()) throw new Error('Due date must be in the future');

  // 题目和学生都得真实存在，否则押金算出来是空的
  const foundProblems = await db.collection('problems')
    .find({ id: { $in: problemIds } }, { projection: { _id: 0, id: 1 } })
    .toArray();
  const foundIds = new Set(foundProblems.map((p) => p.id));
  const missing = problemIds.filter((id) => !foundIds.has(id));
  if (missing.length) throw new Error('Unknown problems: ' + missing.slice(0, 5).join(', '));

  const foundUsers = await db.collection('users')
    .find({ username: { $in: usernames } }, { projection: { _id: 0, username: 1, role: 1 } })
    .toArray();
  const foundNames = new Set(foundUsers.map((u) => u.username));
  const missingUsers = usernames.filter((u) => !foundNames.has(u));
  if (missingUsers.length) throw new Error('Unknown users: ' + missingUsers.slice(0, 5).join(', '));

  const total = deposit * usernames.length;

  // 预付：钱不够就不许布置。这里不做「部分布置」，那会让账目对不上。
  const balance = await getTokenBalance(db, opts.createdBy);
  const available = (Number(balance.daily) || 0) + (Number(balance.global) || 0);
  if (available < total) {
    throw new Error('Not enough tokens: need ' + total.toLocaleString() + ', have ' + available.toLocaleString());
  }
  await charge(db, opts.createdBy, total);

  const doc = {
    hwid: genHwid(),
    title,
    problemIds,
    createdBy: opts.createdBy,
    createdAt: new Date(),
    dueAt,
    deposit,
    pooled: total,
    status: 'open',
    note: String(opts.note || '').slice(0, 300),
    targets: usernames.map((username) => ({
      username,
      status: 'pending',
      solved: [],          // 已完成的题目 id
      completedAt: null,
      waivedAt: null,
      penalty: 0,
      paidOut: 0,
    })),
  };

  await db.collection('homeworks').insertOne(doc);
  return doc;
}

/**
 * 学生 AC 一道题之后调用。如果这道题属于某个还开着的功课，记一笔进度；
 * 凑满整张列表就把押金转给他。
 *
 * 幂等：同一个 problemId 重复调用不会重复计。
 */
export async function syncProgress(db, username, problemId) {
  const pid = String(problemId || '');
  if (!pid) return null;

  const now = new Date();
  const open = await db.collection('homeworks').find({
    status: 'open',
    problemIds: pid,
    'targets.username': username,
  }).toArray();

  let finished = null;

  for (const hw of open) {
    const idx = hw.targets.findIndex((t) => t.username === username);
    if (idx < 0) continue;
    const target = hw.targets[idx];
    if (target.status !== 'pending') continue;
    if (target.solved.includes(pid)) continue;

    const solved = [...target.solved, pid];
    const allDone = hw.problemIds.every((id) => solved.includes(id));

    if (!allDone) {
      await db.collection('homeworks').updateOne(
        { hwid: hw.hwid, 'targets.username': username },
        { $set: { 'targets.$.solved': solved } }
      );
      continue;
    }

    // 全部做完：押金转给学生，pooled 扣掉这一份。
    // 用 $inc 而不是读改写，避免两个人同时完成时把 pooled 算重。
    const res = await db.collection('homeworks').updateOne(
      { hwid: hw.hwid, 'targets.username': username, 'targets.status': 'pending' },
      {
        $set: {
          'targets.$.solved': solved,
          'targets.$.status': 'done',
          'targets.$.completedAt': now,
          'targets.$.paidOut': hw.deposit,
        },
        $inc: { pooled: -hw.deposit },
      }
    );
    if (res.modifiedCount === 0) continue;   // 别人已经处理过

    await credit(db, username, hw.deposit);
    finished = { hwid: hw.hwid, title: hw.title, deposit: hw.deposit };
  }

  return finished;
}

/**
 * 学生放弃。自己付 deposit 抵消，那笔钱不转给任何人；
 * 管理员当时押的那份退回给他。
 */
export async function waive(db, username, hwid) {
  const hw = await db.collection('homeworks').findOne({ hwid: String(hwid) });
  if (!hw) throw new Error('Assignment not found');
  if (hw.status !== 'open') throw new Error('This assignment is already closed');
  if (new Date(hw.dueAt).getTime() < Date.now()) throw new Error('This assignment is already due');

  const target = (hw.targets || []).find((t) => t.username === username);
  if (!target) throw new Error('You are not on this assignment');
  if (target.status !== 'pending') throw new Error('Already ' + target.status);

  const balance = await getTokenBalance(db, username);
  const available = (Number(balance.daily) || 0) + (Number(balance.global) || 0);
  if (available < hw.deposit) {
    throw new Error('Waiving costs ' + hw.deposit.toLocaleString()
      + ' tokens; you have ' + available.toLocaleString());
  }

  // 先扣钱（可能抛错），再改状态 —— 顺序反了会出现「标记已放弃但没扣钱」
  await charge(db, username, hw.deposit);

  const res = await db.collection('homeworks').updateOne(
    { hwid: hw.hwid, 'targets.username': username, 'targets.status': 'pending' },
    {
      $set: {
        'targets.$.status': 'waived',
        'targets.$.waivedAt': new Date(),
        'targets.$.penalty': hw.deposit,
      },
      $inc: { pooled: -hw.deposit },
    }
  );
  if (res.modifiedCount === 0) {
    // 状态已经变了（另一次点击赢了），把刚扣的钱还回去
    await credit(db, username, hw.deposit);
    throw new Error('Already processed');
  }

  // 管理员拿回他押的这一份 —— 学生自己已经把代价付过了
  await credit(db, hw.createdBy, hw.deposit);
  return { hwid: hw.hwid, penalty: hw.deposit, burned: hw.deposit };
}

/**
 * 把过了 dueAt 还没交的自动按放弃处理。
 * 钱不够的标成 overdue，不扣成负数 —— 让学生欠债会让余额变成负数，
 * 站里所有「够不够」的判断都得跟着改，不值得。
 */
export async function settleExpired(db) {
  const now = new Date();
  const hws = await db.collection('homeworks').find({
    status: 'open',
    dueAt: { $lt: now },
  }).toArray();

  const summary = [];
  for (const hw of hws) {
    let done = 0, waived = 0, overdue = 0;
    for (const target of hw.targets) {
      if (target.status !== 'pending') continue;
      const balance = await getTokenBalance(db, target.username);
      const available = (Number(balance.daily) || 0) + (Number(balance.global) || 0);

      if (available >= hw.deposit) {
        try {
          await charge(db, target.username, hw.deposit);
          await db.collection('homeworks').updateOne(
            { hwid: hw.hwid, 'targets.username': target.username, 'targets.status': 'pending' },
            {
              $set: {
                'targets.$.status': 'waived',
                'targets.$.waivedAt': now,
                'targets.$.penalty': hw.deposit,
              },
              $inc: { pooled: -hw.deposit },
            }
          );
          await credit(db, hw.createdBy, hw.deposit);
          waived++;
        } catch (e) { overdue++; }
      } else {
        await db.collection('homeworks').updateOne(
          { hwid: hw.hwid, 'targets.username': target.username, 'targets.status': 'pending' },
          { $set: { 'targets.$.status': 'overdue', 'targets.$.waivedAt': now } }
        );
        overdue++;
      }
    }
    done = hw.targets.filter((t) => t.status === 'done').length;

    await db.collection('homeworks').updateOne(
      { hwid: hw.hwid },
      { $set: { status: 'closed', closedAt: now } }
    );
    summary.push({ hwid: hw.hwid, done, waived, overdue });
  }
  return summary;
}

/** 学生视角：我还欠哪些 */
export async function listForUser(db, username) {
  return db.collection('homeworks')
    .find({ 'targets.username': username })
    .sort({ createdAt: -1 })
    .limit(50)
    .toArray();
}

/** 管理员视角：我布置过哪些 */
export async function listForAdmin(db, createdBy) {
  return db.collection('homeworks')
    .find({ createdBy })
    .sort({ createdAt: -1 })
    .limit(100)
    .toArray();
}

export async function getHomework(db, hwid) {
  return db.collection('homeworks').findOne({ hwid: String(hwid) });
}
