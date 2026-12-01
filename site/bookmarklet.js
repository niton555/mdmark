// ページ内で実行される関数（toString で文字列化するため自己完結させる）
function bm(baseUrl) {
  const target = new URL('#import', baseUrl);
  const sel = getSelection();
  if (!sel || sel.isCollapsed) { alert('文字列を選択してから実行してください'); return; }
  const box = document.createElement('div');
  for (let i = 0; i < sel.rangeCount; i++) box.appendChild(sel.getRangeAt(i).cloneContents());
  const t = (n) => n.textContent.replace(/\s+/g, ' ').trim();
  function walk(n) {
    if (n.nodeType === 3) return n.textContent.replace(/\s+/g, ' ');
    if (n.nodeType !== 1) return '';
    const k = [...n.childNodes].map(walk).join('');
    switch (n.tagName) {
      case 'H1': case 'H2': case 'H3': case 'H4': case 'H5': case 'H6': return '\n\n' + '#'.repeat(+n.tagName[1]) + ' ' + k.trim() + '\n\n';
      case 'P': case 'DIV': case 'SECTION': case 'ARTICLE': return '\n\n' + k.trim() + '\n\n';
      case 'BR': return '\n';
      case 'LI': return '\n- ' + k.trim();
      case 'UL': case 'OL': return '\n' + k + '\n';
      case 'B': case 'STRONG': return '**' + k.trim() + '**';
      case 'I': case 'EM': return '*' + k.trim() + '*';
      case 'CODE': return '`' + n.textContent + '`';
      case 'PRE': return '\n\n```\n' + n.textContent.replace(/\n$/, '') + '\n```\n\n';
      case 'A': return n.href ? '[' + k.trim() + '](' + n.href + ')' : k;
      case 'TABLE': {
        const rows = [...n.rows].map((r) => [...r.cells].map((c) => t(c).replace(/\|/g, '\\|')));
        if (!rows.length) return '';
        const w = Math.max(...rows.map((r) => r.length));
        const pad = (r) => '| ' + [...r, ...Array(w - r.length).fill('')].join(' | ') + ' |';
        return '\n\n' + pad(rows[0]) + '\n|' + ' --- |'.repeat(w) + '\n' + rows.slice(1).map(pad).join('\n') + '\n\n';
      }
      case 'SCRIPT': case 'STYLE': return '';
      default: return k;
    }
  }
  const sourceUrl = /^https?:$/.test(location.protocol) ? location.origin + location.pathname : '';
  const md = walk(box).replace(/\n{3,}/g, '\n\n').trim() + '\n\n— ' + document.title + '\n' + sourceUrl + '\n';
  const w = window.open(target.href, '_blank');
  if (!w) { alert('ポップアップがブロックされました'); return; }
  const onMsg = (e) => { if (e.source === w && e.origin === target.origin && e.data && e.data.type === 'mdmark-ready') { w.postMessage({ type: 'mdmark-import', text: md }, target.origin); removeEventListener('message', onMsg); } };
  addEventListener('message', onMsg);
}
const code = 'javascript:(' + bm.toString().replace(/\s*\n\s*/g, ' ') + ')(' + JSON.stringify(new URL('./', location.href).href) + ');void 0';
document.getElementById('bm').href = code;
document.getElementById('code').value = code;
