// textarea 用の Markdown 編集ヘルパー（DOM非依存の純関数 + textarea 操作）
export function toTable(sel) {
  const lines = sel.replace(/\r/g, '').split('\n').filter((l) => l.trim() !== '');
  if (!lines.length) return '';
  const piped = lines.some((l) => l.trim().startsWith('|'));
  const sep = lines.some((l) => l.includes('\t')) ? '\t' : piped ? null : lines.some((l) => l.includes(',')) ? ',' : null;
  const rows = lines.map((l) => {
    if (l.trim().startsWith('|')) return l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    return sep ? splitCsv(l, sep) : null;
  });
  if (rows.includes(null)) { // 区切り文字が無い: 空白区切り（列数は1行目のトークン数。余りは最終列に連結）
    const toks = lines.map((l) => l.trim().split(/\s+/));
    const n = toks[0].length;
    return build(toks.map((t) => t.length > n ? [...t.slice(0, n - 1), t.slice(n - 1).join(' ')] : t));
  }
  return build(rows);
}
function splitCsv(line, sep) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"' && cur === '') q = true;
    else if (c === sep) { out.push(cur.trim()); cur = ''; }
    else cur += c;
  }
  out.push(cur.trim()); return out;
}
function build(rows) {
  const w = Math.max(...rows.map((r) => r.length));
  const esc = (s) => s.replace(/\|/g, '\\|');
  const pad = (r) => '| ' + [...r, ...Array(w - r.length).fill('')].map(esc).join(' | ') + ' |';
  const isSep = (r) => r.length && r.every((c) => /^:?-{3,}:?$/.test(c));
  const body = rows.filter((r, i) => !(i === 1 && isSep(r)));
  return [pad(body[0]), '|' + ' --- |'.repeat(w), ...body.slice(1).map(pad)].join('\n');
}
export function emptyTable(cols, rows) {
  const head = Array.from({ length: cols }, (_, i) => `見出し${i + 1}`);
  return build([head, ...Array.from({ length: rows }, () => Array(cols).fill(''))]);
}

export function createEditor(ta, onChange, isTableCell = () => false) {
  function replace(start, end, text, selStart = start + text.length, selEnd = selStart) {
    ta.focus(); ta.setSelectionRange(start, end);
    if (!document.execCommand || !document.execCommand('insertText', false, text)) { ta.setRangeText(text, start, end, 'end'); }
    ta.setSelectionRange(selStart, selEnd); onChange();
  }
  const sel = () => ({ s: ta.selectionStart, e: ta.selectionEnd, v: ta.value });
  function wrap(l, r = l, ph = '文字') {
    const { s, e, v } = sel(); const t = v.slice(s, e);
    if (t.startsWith(l) && t.endsWith(r) && t.length >= l.length + r.length) { const inner = t.slice(l.length, t.length - r.length); return replace(s, e, inner, s, s + inner.length); }
    if (v.slice(s - l.length, s) === l && v.slice(e, e + r.length) === r) return replace(s - l.length, e + r.length, t, s - l.length, s - l.length + t.length);
    const body = t || ph; replace(s, e, l + body + r, s + l.length, s + l.length + body.length);
  }
  function lineRange() {
    const { s, e, v } = sel();
    const a = v.lastIndexOf('\n', s - 1) + 1; let b = v.indexOf('\n', e > s && v[e - 1] === '\n' ? e - 1 : e); if (b < 0) b = v.length;
    return { a, b, v };
  }
  function prefix(fn) { // 選択行ごとに接頭辞を付け外し
    const { a, b, v } = lineRange(); const lines = v.slice(a, b).split('\n');
    const out = fn(lines).join('\n'); replace(a, b, out, a, a + out.length);
  }
  const toggle = (re, mk) => (lines) => lines.every((l) => re.test(l)) ? lines.map((l) => l.replace(re, '')) : lines.map((l, i) => mk(l.replace(re, ''), i));
  const actions = {
    bold: () => wrap('**'), italic: () => wrap('*'), strike: () => wrap('~~'), code: () => wrap('`', '`', 'code'),
    secret: () => {
      const { s, e, v } = sel();
      const delimiter = isTableCell(v, s, e) ? '\\|\\|' : '||';
      wrap(delimiter, delimiter, '秘密');
    },
    h: (lv) => prefix((ls) => ls.map((l) => { const m = /^(#{1,6})\s+/.exec(l); const base = l.replace(/^#{1,6}\s+/, ''); return m && m[1].length === lv ? base : '#'.repeat(lv) + ' ' + base; })),
    ul: () => prefix(toggle(/^\s*[-*](?![ \t]+\[[ xX]\])[ \t]+/, (l) => '- ' + l)),
    ol: () => prefix(toggle(/^\s*\d+\.\s+/, (l, i) => `${i + 1}. ${l}`)),
    task: () => prefix(toggle(/^\s*-\s\[[ xX]\]\s+/, (l) => '- [ ] ' + l)),
    quote: () => prefix(toggle(/^>\s?/, (l) => '> ' + l)),
    hr: () => { const { s, e, v } = sel(); const pre = s > 0 && v[s - 1] !== '\n' ? '\n\n' : ''; replace(s, e, pre + '---\n\n'); },
    codeblock: () => { const { s, e, v } = sel(); const t = v.slice(s, e) || 'コード'; const pre = s > 0 && v[s - 1] !== '\n' ? '\n' : ''; const txt = pre + '```\n' + t + '\n```\n'; replace(s, e, txt, s + pre.length + 4, s + pre.length + 4 + t.length); },
    link: () => { const { s, e, v } = sel(); const t = v.slice(s, e) || 'リンク'; const txt = `[${t}](https://)`; replace(s, e, txt, s + t.length + 3, s + txt.length - 1); },
    table: (c = 3, r = 2) => { const { s, e, v } = sel(); const t = v.slice(s, e).trim(); const pre = s > 0 && v[s - 1] !== '\n' ? '\n\n' : ''; replace(s, e, pre + (t ? toTable(t) : emptyTable(c, r)) + '\n\n'); },
  };

  ta.addEventListener('keydown', (ev) => {
    const mod = ev.ctrlKey || ev.metaKey;
    if (mod && !ev.shiftKey && !ev.altKey) {
      const k = ev.key.toLowerCase(); const m = { b: 'bold', i: 'italic', k: 'link' }[k];
      if (m) { ev.preventDefault(); actions[m](); return; }
    }
    if (ev.key === 'Tab' && !ev.shiftKey && !ev.isComposing) { // タブ幅で字下げ（フォーカス移動を妨げないよう箇条書き行のみ）
      const { a, v } = lineRange(); if (/^\s*([-*]|\d+\.)\s/.test(v.slice(a, v.indexOf('\n', a) < 0 ? v.length : v.indexOf('\n', a)))) { ev.preventDefault(); replace(a, a, '  ', ta.selectionStart + 2); }
    }
    if (ev.key === 'Enter' && !ev.shiftKey && !mod && !ev.isComposing && ta.selectionStart === ta.selectionEnd) { // リスト継続
      const { s, v } = sel(); const a = v.lastIndexOf('\n', s - 1) + 1; const line = v.slice(a, s);
      const m = /^(\s*)(?:([-*])|(\d+)\.)\s(\[[ xX]\]\s)?(.*)$/.exec(line);
      if (m) {
        ev.preventDefault();
        if (m[5] === '' ) return replace(a, s, ''); // 空項目でリスト終了
        const mark = m[2] ? m[2] : `${+m[3] + 1}.`; replace(s, s, `\n${m[1]}${mark} ${m[4] ? '[ ] ' : ''}`);
      }
    }
  });
  return actions;
}
