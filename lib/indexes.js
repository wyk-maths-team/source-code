// lib/indexes.js
//
// 高频查询需要的索引，集中定义一次。
//
// 两个入口共用这份定义：
//   - tools/ensure-indexes.mjs（本地 CLI，可以 --apply）
//   - POST /api/db-health?action=indexes（部署后由 admin 触发）
//
// 为什么不放在启动路径里：每次冷启动都 createIndex 会白白消耗 Atlas 的操作配额，
// 而索引是「建一次、长期生效」的东西。
//
// 每条都必须写清楚「为什么」—— 索引有写入成本，
// 没有真实查询形态支撑的索引只是让每次 insert 变慢。

export const INDEX_PLAN = [
  {
    collection: 'messages',
    keys: { username: 1, createdAt: -1 },
    why: 'messages 列表：按用户取、按时间倒序，此前该集合一个索引都没有',
  },
  {
    collection: 'messages',
    keys: { username: 1, read: 1 },
    why: '未读数：心跳每 30 秒执行 countDocuments({username, read:false})',
  },
  {
    collection: 'submissions',
    keys: { status: 1, timestamp: -1 },
    why: '提交列表按 status 过滤再按时间排序，现有索引不带 status',
  },
  {
    collection: 'submissions',
    keys: { schoolId: 1, timestamp: -1 },
    why: 'School Submissions / 按学校筛选提交：先匹配提交时的学校快照再按时间排序',
  },
  {
    collection: 'users',
    keys: { schoolId: 1 },
    why: 'Organizations 成员统计、排行榜 School 范围与管理端按学校隔离',
  },
  {
    collection: 'rate_limits',
    keys: { expiresAt: 1 },
    options: { expireAfterSeconds: 0 },
    why: '分布式限流桶按访问顺延 expiresAt，TTL 自动回收过期 IP/用户桶，避免集合无限增长',
  },
  {
    collection: 'pk_bet_invitations', keys: { id: 1 }, options: { unique: true, name: 'uniq_pk_bet_invitation_id' },
    why: '邀请按 id 查询/退款/接受；唯一约束防止并发创建重复邀请号',
  },
  {
    collection: 'pk_bet_invitations', keys: { status: 1, expiresAt: 1 },
    why: '过期邀请退款扫描与状态机筛选',
  },
  {
    collection: 'pk_bet_invitations', keys: { from: 1, status: 1, createdAt: -1 },
    why: 'outgoing 按发起人查看历史邀请',
  },
  {
    collection: 'pk_bet_invitations', keys: { to: 1, status: 1, expiresAt: 1 },
    why: 'pending 查询收件人的有效邀请',
  },
  {
    collection: 'pk_bet_rooms', keys: { id: 1 }, options: { unique: true, name: 'uniq_pk_bet_room_id' },
    why: '房间 id 是房间/结算/账本的幂等键',
  },
  {
    collection: 'pk_bet_rooms', keys: { status: 1, endAt: 1 },
    why: 'cron expirePkRooms 到期结算扫描',
  },
  {
    collection: 'pk_bet_rooms', keys: { 'players.username': 1, createdAt: -1 },
    why: '用户参与的对局历史与改名/清理查询',
  },
  {
    collection: 'pk_bet_results', keys: { id: 1 }, options: { unique: true, name: 'uniq_pk_bet_result_id' },
    why: '结果永久链接按 id 查询',
  },
  {
    collection: 'pk_bet_results', keys: { roomId: 1 }, options: { unique: true, name: 'uniq_pk_bet_result_room' },
    why: '一间房只能有一个永久结果，防止重复派奖与结果分叉',
  },
  {
    collection: 'pk_bet_results', keys: { 'players.username': 1, createdAt: -1 },
    why: '成就 PK 战绩按用户倒序读取最近 100 场',
  },
  {
    collection: 'pk_bet_ledger', keys: { roomId: 1, kind: 1 },
    why: '按房间核对下注/派奖/手续费流水',
  },,
];

function keyString(keys) {
  return Object.entries(keys).map(([k, v]) => `${k}:${v}`).join(',');
}

/**
 * 幂等补齐索引。已存在的跳过，只返回本次真正创建的那些。
 * @returns {Promise<Array<{collection:string, keys:object, created:boolean, why:string}>>}
 */
export async function ensureIndexes(db) {
  const report = [];

  for (const spec of INDEX_PLAN) {
    const col = db.collection(spec.collection);
    const wanted = keyString(spec.keys);

    let existing = [];
    try {
      existing = await col.indexes();
    } catch {
      existing = [];
    }

    const already = existing.some(idx => keyString(idx.key || {}) === wanted);
    if (already) {
      report.push({ ...spec, created: false });
      continue;
    }

    // options 目前用于 TTL（expireAfterSeconds）；普通索引没有 options，行为保持不变。
    await col.createIndex(spec.keys, spec.options || {});
    report.push({ ...spec, created: true });
  }

  return report;
}
