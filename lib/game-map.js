// lib/game-map.js — /game 关卡树的数据模型与校验
//
// 一张地图 = 若干章节；章节内节点分三类：problem / check / chest。
// 坐标用网格（col, row），前端换算成像素，这样改版不用动数据。
// 星级规则：ceil(题目数 / 3)，最多 3 星。

export const TRACKS = ['HA', 'MO', 'IP'];
export const NODE_TYPES = ['problem', 'check', 'chest'];

export function starCount(problemIds) {
  const n = Array.isArray(problemIds) ? problemIds.length : 0;
  if (!n) return 0;
  return Math.min(3, Math.ceil(n / 3));
}

const clampInt = (v, lo, hi, dflt) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.max(lo, Math.min(hi, Math.round(n)));
};

function cleanNode(raw, prefix) {
  const type = NODE_TYPES.includes(raw?.type) ? raw.type : 'problem';
  const id = String(raw?.id || '').slice(0, 40) || `${prefix}-${Math.random().toString(36).slice(2, 7)}`;
  const problems = Array.isArray(raw?.problems)
    ? raw.problems.map((p) => String(p).trim().toUpperCase()).filter((p) => /^[A-Z]{2}\d{2,}[A-Z0-9]*$/.test(p)).slice(0, 9)
    : [];
  const node = {
    id,
    type,
    title: String(raw?.title || '').slice(0, 60),
    col: clampInt(raw?.col, 0, 60, 0),
    row: clampInt(raw?.row, -12, 12, 0),
    problems,
    text: String(raw?.text || '').slice(0, 400),
    rating: raw?.rating === null || raw?.rating === undefined || raw?.rating === '' ? null : clampInt(raw.rating, 0, 9999, null),
    fog: raw?.fog === true,
  };
  if (type === 'chest') {
    node.chest = {
      tokens: clampInt(raw?.chest?.tokens, 0, 100000, 0),
      opened: raw?.chest?.opened === true,
    };
  }
  return node;
}

export function sanitizeMap(input, track) {
  const chaptersIn = Array.isArray(input?.chapters) ? input.chapters.slice(0, 30) : [];
  const chapters = chaptersIn.map((ch, ci) => {
    const id = String(ch?.id || `ch${ci + 1}`).slice(0, 40);
    const nodes = (Array.isArray(ch?.nodes) ? ch.nodes : []).slice(0, 200).map((n) => cleanNode(n, id));
    const ids = new Set(nodes.map((n) => n.id));
    const edges = (Array.isArray(ch?.edges) ? ch.edges : [])
      .map((e) => (Array.isArray(e) ? e : [e?.from, e?.to]))
      .filter((e) => ids.has(String(e[0])) && ids.has(String(e[1])) && e[0] !== e[1])
      .slice(0, 600)
      .map((e) => [String(e[0]), String(e[1])]);
    return {
      id,
      title: String(ch?.title || '').slice(0, 120),
      order: ci,
      // 章节宝箱：攒够 atStars 颗星可开，给 tokens 个 token
      chest: {
        every: clampInt(ch?.chest?.every, 0, 999, 6),     // 每 N 星一个
        count: clampInt(ch?.chest?.count, 0, 50, 3),      // 本章几个常规箱
        tokens: clampInt(ch?.chest?.tokens, 0, 100000, 20),
        finalAt: ch?.chest?.finalAt == null ? null : clampInt(ch.chest.finalAt, 0, 999, null),
        finalTokens: clampInt(ch?.chest?.finalTokens, 0, 100000, 60),
      },
      nodes,
      edges,
    };
  });
  return {
    track,
    chapters,
    updatedAt: new Date().toISOString(),
  };
}

// ══════════ 出厂地图 ══════════
// HA：第一章「Introduction to MO」，主链 4 列 + 两条支链（一条黑雾 rating 锁）
// MO：第一章「Algebra Warm-up」，同构但不同题号
export function defaultMap(track) {
  const mk = (id, type, title, col, row, problems, extra = {}) => ({
    id, type, title, col, row, problems, text: '', rating: null, fog: false, ...extra,
  });

  if (track === 'HA') {
    const ch = {
      id: 'ch1',
      title: 'Chapter 1 · Introduction to MO',
      nodes: [
        mk('h1', 'problem', '1', 0, 0, ['HA0001', 'HA0002', 'HA0003']),
        mk('h2', 'problem', '2', 1, 0, ['HA0004', 'HA0005', 'HA0006']),
        mk('h3', 'problem', '3', 2, 0, ['HA0007', 'HA0008', 'HA0009']),
        mk('h1b', 'problem', '1b', 1, -1, ['HA0010', 'HA0011', 'HA0012']),
        mk('h1c', 'check', 'Confirm', 1, 1, [], { text: '读完第一章的技巧说明，确认理解了「模运算周期」再继续。' }),
        mk('h1d', 'problem', '1d', 2, -1, ['HA0013', 'HA0014', 'HA0015'], { rating: 1200, fog: true }),
      ],
      edges: [['h1', 'h2'], ['h2', 'h3'], ['h1', 'h1b'], ['h1', 'h1c'], ['h1b', 'h1d']],
    };
    return sanitizeMap({ chapters: [ch] }, track);
  }

  if (track === 'MO') {
    const ch = {
      id: 'mch1',
      title: 'Chapter 1 · Algebra Warm-up',
      nodes: [
        mk('m1', 'problem', '1', 0, 0, ['MO00FG01', 'MO00FG02', 'MO00FG03']),
        mk('m2', 'problem', '2', 1, 0, ['MO00FG04', 'MO00FG05', 'MO00FG06']),
        mk('m3', 'problem', '3', 2, 0, ['MO00FG07', 'MO00FG08', 'MO00FG09']),
        mk('m1b', 'problem', '1b', 1, 1, ['MO00FG10', 'MO00FG11', 'MO00FG12']),
        mk('m1c', 'check', 'Confirm', 1, -1, [], { text: '确认已理解「代入法」与「对称式」的区别。' }),
      ],
      edges: [['m1', 'm2'], ['m2', 'm3'], ['m1', 'm1b'], ['m1', 'm1c'], ['m1b', 'm3']],
    };
    return sanitizeMap({ chapters: [ch] }, track);
  }

  return sanitizeMap({ chapters: [] }, track);
}
