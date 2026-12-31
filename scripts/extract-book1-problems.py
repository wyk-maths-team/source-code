#!/usr/bin/env python3
"""Build Book1 reader + extracted worked-example records from the adapted semantic HTML.

For each example placeholder (B01C...):
  * question figures = figures explicitly referenced by figure number in the curated problem description
    (e.g. "如图 1-7 所示" or "见图 2-18").
  * all remaining nodes after the placeholder, up to next placeholder/new section heading, are worked solution.
  * solution HTML goes to problem.ans (hidden from students); analysis/hints remain in problems.hints.
  * solution regions are removed from the reader HTML so answers are not visible in the book.
"""
from pathlib import Path
from lxml import html as LH, etree
import re, json, sys
ROOT = Path(__file__).resolve().parent.parent
raw_file = ROOT / 'data/book1/assets-cdn.html'
if not raw_file.exists():
    # The adapted full semantic source is kept as an ignored intermediate.
    src = ROOT / 'data/book1/sample.html'
    raw_file.write_text(src.read_text(encoding='utf8'), encoding='utf8')
raw = raw_file.read_text(encoding='utf8')
source_problems = json.loads((ROOT / 'data/book1/problems.json').read_text(encoding='utf8'))
doc = LH.fromstring(raw)
body = doc.body
nodes = list(body)

def tag(n): return n.tag.lower() if isinstance(n.tag, str) else ''
def text(n): return ' '.join(n.text_content().split())
def num_key(major, minor): return str(int(major)) + '-' + str(int(minor))
def figure_numbers(value):
    return {num_key(a, b) for a, b in re.findall(r'图\s*(\d+)\s*[-–—－]\s*(\d+)', value or '')}
def figure_key(n):
    if tag(n) != 'figure': return None
    cap = n.find('figcaption')
    nums = list(figure_numbers(text(cap) if cap is not None else ''))
    return nums[0] if len(nums) == 1 else None
def serialize(n, tail=False):
    return etree.tostring(n, encoding='unicode', method='html', with_tail=tail)

RUNIN = re.compile(r'^(分析|证明|解|说明|讨论|另解|证法|评注|注)(?:[一二三四五六七八九十0-9]+)?[：:]?$')
def is_boundary(n):
    t = tag(n)
    if t in ('h2', 'h3'): return True
    if t == 'h4' and not RUNIN.match(text(n)): return True
    return False

ph = [i for i, n in enumerate(nodes) if tag(n) == 'div' and re.fullmatch(r'B\d+C\d+Q\d+', n.get('id') or '')]
if len(ph) != len(source_problems) or len(ph) != 221: raise SystemExit('placeholder count mismatch')
pmap = {p['id']: p for p in source_problems}
remove = set()
records = []
moved_total = 0
for k, idx in enumerate(ph):
    pid = nodes[idx].get('id'); p = pmap.get(pid)
    if not p: raise SystemExit('missing problem '+pid)
    end = ph[k + 1] if k + 1 < len(ph) else len(nodes)
    for j in range(idx + 1, end):
        if is_boundary(nodes[j]): end = j; break
    region = list(range(idx + 1, end))
    remove.update(region)
    refs = figure_numbers(p['description'])
    moved_nodes = {}; moved_names = []
    for j in region:
        fk = figure_key(nodes[j])
        if fk and fk in refs:
            moved_nodes[j] = serialize(nodes[j], tail=False); moved_names.append(fk)
    missing = refs - set(moved_names)
    if missing: raise SystemExit(pid+' references figures not found in its region: '+repr(missing))
    moved_total += len(moved_nodes)
    # Everything else in the worked-solution region stays hidden in ans (including auxiliary figures).
    solution_parts = []
    for j in region:
        if j in moved_nodes: continue
        piece = serialize(nodes[j], tail=True)
        if piece.strip(): solution_parts.append(piece.strip())
    solution_html = '\n'.join(solution_parts).strip()
    if not solution_html: raise SystemExit('empty solution '+pid)
    stmt = '<p>' + p['description'].replace('&','&amp;').replace('<','&lt;').replace('>','&gt;') + '</p>'
    if moved_nodes:
        stmt += '\n' + '\n'.join(moved_nodes[j] for j in region if j in moved_nodes)
    records.append({
        'id': pid, 'name': '例 ' + str(int(re.search(r'Q(\d+)$', pid).group(1))).zfill(2),
        'statement': stmt, 'ans': solution_html,
        'exact': '' if p['answer'] is None else str(p['answer']),
        'hints': p['hints'], 'questionFigures': moved_names,
        'solutionFigureCount': sum(1 for j in region if tag(nodes[j])=='figure' and j not in moved_nodes),
    })

kept = [serialize(n, tail=True) for i, n in enumerate(nodes) if i not in remove]
processed_body = '\n'.join(x.strip() for x in kept if x.strip())
out_html = '<!DOCTYPE html>\n<html lang="zh-CN"><head><meta charset="utf-8"><title>神奇的几何辅助线</title></head><body>\n' + processed_body + '\n</body></html>\n'
(ROOT / 'public/assets/course/book1.html').write_text(out_html, encoding='utf8')
(ROOT / 'data/book1/extracted-problems.json').write_text(json.dumps(records, ensure_ascii=False, indent=1), encoding='utf8')
# compact review manifest kept next to the reader; no full answers copied here.
manifest = { 'sourceFigures': 341, 'visibleFiguresInReader': processed_body.count('<img'), 'movedIntoProblems': moved_total,
  'hiddenSolutionFigures': sum(r['solutionFigureCount'] for r in records), 'problems': len(records),
  'hints': sum(len(r['hints']) for r in records), 'statementFiguresByProblem': {r['id']: r['questionFigures'] for r in records if r['questionFigures']} }
(ROOT / 'assets/course/book1-manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding='utf8')
print('BOOK1_EXTRACT_OK', json.dumps({k:v for k,v in manifest.items() if k!='statementFiguresByProblem'}, ensure_ascii=False))
print('questions with figures moved into statement:', len(manifest['statementFiguresByProblem']))
