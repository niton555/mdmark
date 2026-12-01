import { encode, decode, parse, CodecError, documentBytes } from './codec.js?v=20261201-2';
import { sanitize } from './sanitize.js?v=20261201-2';
import { createEditor } from './editor.js?v=20261201-2';
import { taskOffsets, latestTaskUpdate } from './tasks.js?v=20261201-2';

const $ = (id) => document.getElementById(id);
const els = { view: $('view'), edit: $('edit'), doc: $('doc'), unlock: $('unlock'), status: $('status'),
  src: $('src'), preview: $('preview'), enc: $('enc'), pass: $('pass'), pass2: $('pass2'), len: $('len'),
  editErr: $('edit-err'), btnEdit: $('btn-edit') };

marked.setOptions({ gfm: true, breaks: true });
marked.use({ extensions: [{
  name: 'secret',
  level: 'inline',
  start(source) { return source.indexOf('||'); },
  tokenizer(source) {
    const match = /^\|\|([^|\n]+)\|\|/.exec(source);
    if (match) return { type: 'secret', raw: match[0], tokens: this.lexer.inlineTokens(match[1]) };
  },
  renderer(token) {
    return '<span class="secret">' + this.parser.parseInline(token.tokens) + '</span>';
  },
  childTokens: ['tokens'],
}] });
let currentText = '', currentEncrypted = false, currentPass = '';
let failCount = 0, routeRevision = 0;
let stopImport, importStarted = false;
const encryptedTitle = 'mdmark（暗号化）';
const taskUpdate = latestTaskUpdate(encode, (fragment, hash) => {
  if (location.hash === hash) history.replaceState(null, '', location.pathname + location.search + '#' + fragment);
}, (error, hash) => {
  if (location.hash === hash) els.status.textContent = error instanceof CodecError ? error.message : 'URLを更新できませんでした';
});

/* ---------- 描画 ---------- */
function render(md, target, interactive = false) {
  const tokens = marked.lexer(md);
  const renderer = new marked.Renderer();
  const plain = marked.Renderer.prototype;
  const ids = new Map();
  let unresolvedTask = false;
  if (interactive) {
    const offsets = taskOffsets(marked, md, tokens);
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, '0')).join('');
    renderer.checkbox = (token) => {
      const offset = offsets.get(token);
      if (offset === undefined) {
        unresolvedTask = true;
        return plain.checkbox.call(renderer, token);
      }
      const id = 'mdmark-task-' + nonce + '-' + ids.size;
      ids.set(id, offset);
      return `<input id="${id}" disabled type="checkbox"${token.checked ? ' checked' : ''}> `;
    };
  }
  const html = marked.parser(tokens, { ...marked.defaults, renderer });
  const tpl = document.createElement('template');
  tpl.innerHTML = sanitize(DOMPurify, html, ids);
  tpl.content.querySelectorAll('input[type=checkbox][id]').forEach((cb) => {
    const offset = ids.get(cb.id);
    cb.removeAttribute('id');
    if (offset === undefined) return;
    cb.disabled = false;
    cb.addEventListener('change', () => toggleTask(offset, cb.checked));
  });
  target.replaceChildren(tpl.content);
  decorate(target);
  if (unresolvedTask) {
    els.status.textContent = 'タスクの位置を確認できないため、閲覧画面での切り替えはできません。編集画面で変更できます。';
  }
}
function mkBtn(label, fn) {
  const b = document.createElement('button'); b.type = 'button'; b.className = 'cp'; b.textContent = label;
  b.addEventListener('click', () => fn(b)); return b;
}
async function copy(text, btn, label = 'コピー') {
  try { await navigator.clipboard.writeText(text); btn.textContent = '✓'; } catch { btn.textContent = '失敗'; }
  setTimeout(() => (btn.textContent = label), 1200);
}
function toggleTask(offset, on) {
  currentText = currentText.slice(0, offset) + (on ? 'x' : ' ') + currentText.slice(offset + 1);
  els.status.textContent = '';
  taskUpdate.schedule(currentText, currentEncrypted ? currentPass : '', location.hash);
}
function decorate(root) {
  root.querySelectorAll('pre').forEach((pre) => {
    const w = document.createElement('div'); w.className = 'wrap-pre';
    pre.replaceWith(w); w.append(pre, mkBtn('コピー', (b) => copy(pre.innerText.replace(/\n$/, ''), b)));
  });
  root.querySelectorAll(':not(pre) > code').forEach((c) => {
    c.after(mkBtn('コピー', (b) => copy(c.textContent, b)));
  });
  root.querySelectorAll('table').forEach((t) => {
    const bar = document.createElement('div'); bar.className = 'tbl-tools';
    bar.append(mkBtn('CSVコピー', (b) => copy(toCsv(t), b, 'CSVコピー')));
    t.before(bar);
  });
  root.querySelectorAll('.secret').forEach((s) => {
    s.addEventListener('click', () => s.classList.toggle('open'));
  });
}
function toCsv(t) {
  const q = (s) => /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  return [...t.rows].map((r) => [...r.cells].map((c) => q(c.innerText.trim())).join(',')).join('\n');
}

/* ---------- モード切替 ---------- */
function showView() { els.view.hidden = false; els.edit.hidden = true; els.btnEdit.hidden = true; }
function showEdit(text = '') {
  els.view.hidden = true; els.edit.hidden = false; els.btnEdit.hidden = true;
  els.src.value = text; els.enc.checked = currentEncrypted; syncEnc(); pv();
}
function syncEnc() {
  els.pass.disabled = els.pass2.disabled = !els.enc.checked;
  if (els.enc.checked && currentPass && !els.pass.value) els.pass.value = els.pass2.value = currentPass;
}
function pv() { render(els.src.value, els.preview); }

function resetDocument() {
  const revision = ++routeRevision;
  taskUpdate.cancel();
  stopImport?.();
  currentText = ''; currentEncrypted = false; currentPass = ''; failCount = 0;
  els.doc.replaceChildren();
  els.preview.replaceChildren();
  els.src.value = els.pass.value = els.pass2.value = $('unlock-pass').value = '';
  els.status.textContent = els.editErr.textContent = els.len.textContent = $('unlock-err').textContent = '';
  els.len.classList.remove('warn');
  els.unlock.hidden = true;
  document.title = 'mdmark';
  return revision;
}

async function route() {
  const revision = resetDocument();
  if (location.hash === '#import') {
    showEdit();
    startImport();
    return;
  }
  let p;
  try { p = parse(location.hash); } catch (e) { showView(); els.unlock.hidden = true; els.doc.textContent = e.message; return; }
  if (p.empty) { showEdit(); return; }
  showView();
  if (p.encrypted) { document.title = encryptedTitle; els.unlock.hidden = false; $('unlock-pass').focus(); return; }
  els.unlock.hidden = true;
  const hash = location.hash;
  try {
    const text = await decode(hash);
    if (revision !== routeRevision || hash !== location.hash) return;
    currentText = text;
    render(text, els.doc, true);
    document.title = titleOf(text);
    els.btnEdit.hidden = false;
  } catch (e) {
    if (revision === routeRevision && hash === location.hash) els.doc.textContent = e.message;
  }
}
function titleOf(md) { const m = /^\s*#+\s+(.+)$/m.exec(md); return (m ? m[1] : 'mdmark').slice(0, 60); }

/* ---------- イベント ---------- */
$('unlock-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (els.unlock.hidden || els.view.hidden) return;
  const pass = $('unlock-pass').value, err = $('unlock-err'); err.textContent = '';
  const revision = ++routeRevision, hash = location.hash;
  if (failCount) await new Promise((r) => setTimeout(r, Math.min(failCount, 6) * 700));
  if (revision !== routeRevision || hash !== location.hash) return;
  try {
    const text = await decode(hash, pass);
    if (revision !== routeRevision || hash !== location.hash) return;
    currentText = text; currentPass = pass; currentEncrypted = true; failCount = 0;
    render(text, els.doc, true);
    $('unlock-pass').value = ''; els.unlock.hidden = true; els.btnEdit.hidden = false;
  } catch (e) {
    if (revision !== routeRevision || hash !== location.hash) return;
    failCount++; err.textContent = e instanceof CodecError ? e.message : '復号に失敗しました';
  }
});
els.btnEdit.addEventListener('click', () => {
  if (els.btnEdit.hidden) return;
  taskUpdate.cancel();
  showEdit(currentText);
});
$('btn-new').addEventListener('click', () => {
  history.replaceState(null, '', location.pathname + location.search);
  route();
});
els.src.addEventListener('input', pv);
// Find the selection in a Marked table cell before choosing the mask delimiters.
function isTableCell(text, start, end) {
  if (text.slice(start, end).includes('\n')) return false;
  const marker = 'mdmarkcell' + crypto.getRandomValues(new Uint32Array(2)).join('x');
  const first = marker + 'start';
  const last = marker + 'end';
  const probe = text.slice(0, start) + first + text.slice(start, end) + last + text.slice(end);
  let found = false;
  marked.walkTokens(marked.lexer(probe), (token) => {
    if (token.type === 'table') {
      found ||= [token.header, ...token.rows].some((row) =>
        row.some((cell) => cell.text.includes(first) && cell.text.includes(last)));
    }
  });
  return found;
}

const ed = createEditor(els.src, pv, isTableCell);
$('toolbar').addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); }); // 選択範囲を保持
$('toolbar').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const act = b.dataset.act;
  if (act === 'table') ed.table(Math.min(12, Math.max(1, +$('t-cols').value || 3)), Math.min(50, Math.max(1, +$('t-rows').value || 2)));
  else ed[act](b.dataset.arg ? +b.dataset.arg : undefined);
});
els.enc.addEventListener('change', syncEnc);
$('btn-gen').addEventListener('click', generate);
$('btn-copy-url').addEventListener('click', async (ev) => { const button = ev.currentTarget; if (await generate()) copy(location.href, button, 'URLコピー'); });
async function generate() {
  if (els.edit.hidden) return false;
  if (stopImport) {
    stopImport();
    els.status.textContent = '';
  }
  els.editErr.textContent = '';
  const useEnc = els.enc.checked;
  if (useEnc && (!els.pass.value || els.pass.value !== els.pass2.value)) { els.editErr.textContent = 'パスフレーズが空、または確認と一致しません'; return false; }
  const revision = ++routeRevision, hash = location.hash;
  taskUpdate.cancel();
  const text = els.src.value, pass = useEnc ? els.pass.value : '';
  try {
    const frag = await encode(text, pass);
    if (revision !== routeRevision || hash !== location.hash) return false;
    history.replaceState(null, '', location.pathname + location.search + '#' + frag);
  } catch (error) {
    if (revision === routeRevision && hash === location.hash) {
      els.editErr.textContent = error instanceof CodecError ? error.message : 'URLを生成できませんでした';
    }
    return false;
  }
  currentText = text; currentEncrypted = useEnc; currentPass = pass;
  const n = location.href.length;
  els.len.textContent = `URL ${n.toLocaleString()} 文字` + (n > 4000 ? '（長め：同期や共有で切れる恐れ）' : '');
  els.len.classList.toggle('warn', n > 4000);
  document.title = useEnc ? encryptedTitle : titleOf(text);
  return true;
}

/* ブックマークレットは外部サイトから開くため、送信元を表示して取り込みを確認する。 */
function startImport() {
  const opener = window.opener;
  if (!opener || importStarted) {
    els.status.textContent = opener ? '取り込みを開始するにはブックマークレットを実行してください' : '取り込み元のウィンドウが見つかりません';
    return;
  }
  importStarted = true;
  els.status.textContent = '取り込み待機中…';
  function receive(ev) {
    if (location.hash !== '#import' || ev.source !== opener || !/^https?:\/\//.test(ev.origin) ||
        ev.data?.type !== 'mdmark-import' || typeof ev.data.text !== 'string') return;
    stopImport();
    history.replaceState(null, '', location.pathname + location.search);
    try {
      documentBytes(ev.data.text);
    } catch (error) {
      els.status.textContent = error.message;
      return;
    }
    if (window.confirm(`${ev.origin} から Markdown を取り込みますか？`)) {
      showEdit(ev.data.text);
      els.status.textContent = '外部ページから取り込みました。内容を確認してください';
    } else {
      els.status.textContent = '取り込みをキャンセルしました';
    }
  }
  stopImport = () => {
    window.removeEventListener('message', receive);
    stopImport = undefined;
  };
  window.addEventListener('message', receive);
  opener.postMessage({ type: 'mdmark-ready' }, '*');
}
window.addEventListener('hashchange', route);
route();
