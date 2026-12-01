import { encode, decode, parse, CodecError } from './codec.js';
import { sanitize } from './sanitize.js';
import { createEditor } from './editor.js';

const $ = (id) => document.getElementById(id);
const els = { view: $('view'), edit: $('edit'), doc: $('doc'), unlock: $('unlock'), status: $('status'),
  src: $('src'), preview: $('preview'), enc: $('enc'), pass: $('pass'), pass2: $('pass2'), len: $('len'),
  editErr: $('edit-err'), btnEdit: $('btn-edit') };

marked.setOptions({ gfm: true, breaks: true });
let currentText = '', currentEncrypted = false, currentPass = '';
let failCount = 0, clipTimer = null;

/* ---------- 描画 ---------- */
function mask(md) { // ||秘密|| -> <span class="secret">（コード内は対象外）
  return md.split(/(```[\s\S]*?```|`[^`\n]*`)/g).map((p, i) => i % 2 ? p : p.replace(/\|\|([^|\n]+?)\|\|/g, '<span class="secret">$1</span>')).join('');
}
function render(md, target, interactive = false) {
  const html = sanitize(DOMPurify, marked.parse(mask(md)));
  const tpl = document.createElement('template');
  tpl.innerHTML = html; // サニタイズ済み
  target.replaceChildren(tpl.content);
  decorate(target, interactive);
}
function mkBtn(label, fn) {
  const b = document.createElement('button'); b.type = 'button'; b.className = 'cp'; b.textContent = label;
  b.addEventListener('click', () => fn(b)); return b;
}
async function copy(text, btn, label = 'コピー') {
  try { await navigator.clipboard.writeText(text); btn.textContent = '✓'; } catch { btn.textContent = '失敗'; }
  setTimeout(() => (btn.textContent = label), 1200);
  clearTimeout(clipTimer);
  clipTimer = setTimeout(() => navigator.clipboard.writeText(' ').catch(() => {}), 30000);
}
function toggleTask(idx, on) {
  let n = 0, fence = false;
  currentText = currentText.split('\n').map((l) => {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    if (!fence && /^\s*[-*+]\s\[[ xX]\]/.test(l) && n++ === idx) return l.replace(/\[[ xX]\]/, on ? '[x]' : '[ ]');
    return l;
  }).join('\n');
  encode(currentText, currentEncrypted ? currentPass : '').then((f) => history.replaceState(null, '', location.pathname + '#' + f));
}
function decorate(root, interactive) {
  root.querySelectorAll('input[type=checkbox]').forEach((cb, i) => {
    if (!interactive) return;
    cb.disabled = false; cb.addEventListener('change', () => toggleTask(i, cb.checked));
  });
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
function showView() { els.view.hidden = false; els.edit.hidden = true; els.btnEdit.hidden = false; }
function showEdit(text = '') {
  els.view.hidden = true; els.edit.hidden = false; els.btnEdit.hidden = true;
  els.src.value = text; els.enc.checked = currentEncrypted; syncEnc(); pv();
}
function syncEnc() {
  els.pass.disabled = els.pass2.disabled = !els.enc.checked;
  if (els.enc.checked && currentPass && !els.pass.value) els.pass.value = els.pass2.value = currentPass;
}
function pv() { render(els.src.value, els.preview); }

async function route() {
  els.status.textContent = '';
  let p;
  try { p = parse(location.hash); } catch (e) { showView(); els.unlock.hidden = true; els.doc.textContent = e.message; return; }
  if (p.empty) { currentEncrypted = false; currentPass = ''; showEdit(''); return; }
  showView();
  if (p.encrypted) { els.unlock.hidden = false; els.doc.replaceChildren(); $('unlock-pass').focus(); return; }
  els.unlock.hidden = true;
  try { currentText = await decode(location.hash); currentEncrypted = false; render(currentText, els.doc, true); document.title = titleOf(currentText); }
  catch (e) { els.doc.textContent = e.message; }
}
function titleOf(md) { const m = /^\s*#+\s+(.+)$/m.exec(md); return (m ? m[1] : 'mdmark').slice(0, 60); }

/* ---------- イベント ---------- */
$('unlock-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const pass = $('unlock-pass').value, err = $('unlock-err'); err.textContent = '';
  if (failCount) await new Promise((r) => setTimeout(r, Math.min(failCount, 6) * 700));
  try {
    currentText = await decode(location.hash, pass); currentPass = pass; currentEncrypted = true; failCount = 0;
    $('unlock-pass').value = ''; els.unlock.hidden = true; render(currentText, els.doc, true); document.title = titleOf(currentText);
  } catch (e) { failCount++; err.textContent = e instanceof CodecError ? e.message : '復号に失敗しました'; }
});
els.btnEdit.addEventListener('click', () => showEdit(currentText));
$('btn-new').addEventListener('click', () => { currentText = ''; currentEncrypted = false; currentPass = ''; history.replaceState(null, '', location.pathname); document.title = 'mdmark'; showEdit(''); });
els.src.addEventListener('input', pv);
const ed = createEditor(els.src, pv);
$('toolbar').addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); }); // 選択範囲を保持
$('toolbar').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const act = b.dataset.act;
  if (act === 'table') ed.table(Math.min(12, Math.max(1, +$('t-cols').value || 3)), Math.min(50, Math.max(1, +$('t-rows').value || 2)));
  else ed[act](b.dataset.arg ? +b.dataset.arg : undefined);
});
els.enc.addEventListener('change', syncEnc);
$('btn-gen').addEventListener('click', generate);
$('btn-copy-url').addEventListener('click', async (ev) => { if (await generate()) copy(location.href, ev.currentTarget, 'URLコピー'); });
async function generate() {
  els.editErr.textContent = '';
  const useEnc = els.enc.checked;
  if (useEnc && (!els.pass.value || els.pass.value !== els.pass2.value)) { els.editErr.textContent = 'パスフレーズが空、または確認と一致しません'; return false; }
  const frag = await encode(els.src.value, useEnc ? els.pass.value : '');
  history.replaceState(null, '', location.pathname + '#' + frag);
  currentText = els.src.value; currentEncrypted = useEnc; currentPass = useEnc ? els.pass.value : '';
  const n = location.href.length;
  els.len.textContent = `URL ${n.toLocaleString()} 文字` + (n > 4000 ? '（長め：同期や共有で切れる恐れ）' : '');
  els.len.classList.toggle('warn', n > 4000);
  document.title = titleOf(currentText);
  return true;
}

/* ブックマークレット連携: #import で開かれたとき postMessage で本文を受け取る（エディタの入力欄にのみ反映） */
window.addEventListener('message', (ev) => {
  if (location.hash !== '#import' || !ev.data || ev.data.type !== 'mdmark-import' || typeof ev.data.text !== 'string') return;
  showEdit(ev.data.text);
});
window.addEventListener('hashchange', () => { if (location.hash !== '#import') route(); });
if (location.hash === '#import') { showEdit(''); els.status.textContent = '取り込み待機中…'; if (window.opener) window.opener.postMessage({ type: 'mdmark-ready' }, '*'); }
else route();
