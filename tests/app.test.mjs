import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { encode, decode } from '../site/codec.js';
import { latestTaskUpdate } from '../site/tasks.js';

const read = (name) => readFileSync(new URL('../site/' + name, import.meta.url), 'utf8');
let run = 0;
const mountPath = process.env.MDMARK_MOUNT || '/';
async function open(t, hash, configure = () => {}) {
  const { window } = new JSDOM(read('index.html'), {
    url: 'https://md.example.test' + mountPath + '?test=1#' + hash,
    runScripts: 'outside-only',
  });
  const globals = {};
  for (const key of ['window', 'document', 'location', 'history', 'navigator', 'marked', 'DOMPurify']) {
    globals[key] = Object.getOwnPropertyDescriptor(globalThis, key);
  }
  t.after(() => {
    window.close();
    for (const [key, descriptor] of Object.entries(globals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  window.eval(read('vendor/marked.min.js'));
  window.eval(read('vendor/purify.min.js'));
  configure(window);
  for (const key of Object.keys(globals)) {
    Object.defineProperty(globalThis, key, { value: key === 'window' ? window : window[key], configurable: true });
  }
  await import('../site/app.js?run=' + ++run);
  return window;
}

async function until(probe) {
  for (let i = 0; i < 300; i++) {
    const result = probe();
    if (result) return result;
    await sleep(10);
  }
  assert.fail('画面または URL が更新されませんでした');
}

test('暗号化文書の GFM タスクだけが操作でき、連続変更の最終状態を URL に保存する', async (t) => {
  const lines = [
    '||マスク||', '', '<input id="fake" type="checkbox">', '', '~~~', '- [ ] フェンス', '~~~',
    '', '    - [ ] 字下げコード', '', '1. [ ] 番号付き', '   - [X] 入れ子',
    '', '> - [ ] 引用', '', '- [ ] 最後',
  ];
  const pass = 'test phrase';
  const fragment = await encode(lines.join('\r\n'), pass);
  const window = await open(t, fragment);
  const { document, location } = window;
  document.getElementById('unlock-pass').value = pass;
  document.getElementById('unlock-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  const checkboxes = await until(() => {
    const boxes = [...document.querySelectorAll('#doc input[type=checkbox]')];
    return boxes.length && boxes;
  });
  assert.equal(checkboxes.length, 5);
  assert.equal(checkboxes[0].disabled, true);
  assert.equal(checkboxes[0].hasAttribute('id'), false);
  assert.ok(checkboxes.slice(1).every((box) => !box.disabled && !box.id));
  const changes = [];
  const replace = window.history.replaceState.bind(window.history);
  window.history.replaceState = (...args) => { changes.push(args[2]); replace(...args); };
  for (const [index, checked] of [[1, true], [2, false], [3, true], [4, true], [4, false]]) {
    checkboxes[index].checked = checked;
    checkboxes[index].dispatchEvent(new window.Event('change'));
  }
  await until(() => location.hash !== '#' + fragment);
  for (const [index, value] of [[10, '1. [x] 番号付き'], [11, '   - [ ] 入れ子'], [13, '> - [x] 引用']]) {
    lines[index] = value;
  }
  assert.equal(await decode(location.hash, pass), lines.join('\r\n'));
  assert.equal(changes.length, 1);
  assert.equal(location.search, '?test=1');
  assert.equal(location.pathname, mountPath);
});

test('処理中だった URL 更新が後から完了しても、最新の保存結果を上書きしない', async () => {
  const pending = new Map();
  const commits = [];
  const taskUpdate = latestTaskUpdate((text) => new Promise((resolve) => pending.set(text, resolve)),
    (fragment) => commits.push(fragment), assert.fail, 0);
  taskUpdate.schedule('old', '', '#original');
  await until(() => pending.has('old'));
  taskUpdate.schedule('new', '', '#original');
  await until(() => pending.has('new'));
  pending.get('new')('new');
  await until(() => commits.length);
  pending.get('old')('old');
  await sleep(10);
  assert.deepEqual(commits, ['new']);
});

test('取り込みは指定の opener からの Web メッセージを確認のうえ一回だけ受け付ける', async (t) => {
  const opener = { postMessage: () => {} };
  const prompts = [];
  const window = await open(t, 'import', (win) => {
    win.opener = opener;
    win.confirm = (message) => { prompts.push(message); return true; };
  });
  const source = window.document.getElementById('src');
  const send = (sender, origin, text) => window.dispatchEvent(new window.MessageEvent('message', {
    source: sender, origin, data: { type: 'mdmark-import', text },
  }));
  send(window, 'https://other.example.test', 'other');
  send(opener, 'null', 'opaque');
  assert.equal(source.value, '');
  assert.deepEqual(prompts, []);
  send(opener, 'https://source.example.test', 'first');
  send(opener, 'https://source.example.test', 'second');
  assert.equal(source.value, 'first');
  assert.equal(window.location.hash, '');
  assert.equal(window.location.pathname, mountPath);
  assert.match(window.document.getElementById('status').textContent, /内容を確認/);
  assert.deepEqual(prompts, ['https://source.example.test から Markdown を取り込みますか？']);
});

test('取り込みを拒否すると編集中の本文を維持する', async (t) => {
  const opener = { postMessage: () => {} };
  const window = await open(t, 'import', (win) => {
    win.opener = opener;
    win.confirm = () => false;
  });
  const source = window.document.getElementById('src');
  source.value = 'draft';
  window.dispatchEvent(new window.MessageEvent('message', {
    source: opener, origin: 'https://source.example.test',
    data: { type: 'mdmark-import', text: 'replacement' },
  }));
  assert.equal(source.value, 'draft');
  assert.equal(window.location.hash, '');
  assert.equal(window.location.pathname, mountPath);
});

test('URL コピーには生成した URL を一度だけ書き込む', async (t) => {
  const writes = [];
  const window = await open(t, '', (win) => {
    Object.defineProperty(win.navigator, 'clipboard', {
      value: { writeText: async (value) => { writes.push(value); } },
    });
  });
  const { document } = window;
  document.getElementById('src').value = 'clipboard test';
  const button = document.getElementById('btn-copy-url');
  button.click();
  await until(() => button.textContent === '✓');
  assert.deepEqual(writes, [window.location.href]);
  assert.equal(await decode(window.location.hash), 'clipboard test');
});

test('暗号化のタスク保存中に新規・編集・別URLへ遷移しても、古い保存結果を破棄する', async (t) => {
  const pass = 'test phrase';
  const original = await encode('# 秘密の見出し\n\n- [ ] タスク', pass);
  const other = await encode('# 次の文書');
  for (const action of ['new', 'edit', 'hashchange']) {
    await t.test(action, async (child) => {
      const window = await open(child, original);
      const { document, location } = window;
      const get = (id) => document.getElementById(id);
      assert.equal(get('btn-edit').hidden, true);
      assert.equal(document.title, 'mdmark（暗号化）');
      get('unlock-pass').value = pass;
      get('unlock-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
      const box = await until(() => document.querySelector('#doc input'));
      assert.equal(document.title, 'mdmark（暗号化）');
      assert.equal(get('btn-edit').hidden, false);

      const subtle = crypto.subtle;
      const encrypt = subtle.encrypt.bind(subtle);
      let finish;
      subtle.encrypt = async (...args) => {
        const encrypted = await encrypt(...args);
        return new Promise((resolve) => { finish = () => resolve(encrypted); });
      };
      child.after(() => { delete subtle.encrypt; });
      box.click();
      await until(() => finish);

      if (action === 'hashchange') {
        location.hash = other;
        await until(() => document.title === '次の文書');
      } else {
        get('btn-' + action).click();
      }
      finish();
      await sleep(20);
      assert.equal(location.hash, action === 'edit' ? '#' + original : action === 'new' ? '' : '#' + other);
      assert.equal(location.search, '?test=1');
      assert.equal(location.pathname, mountPath);
      if (action === 'edit') {
        assert.match(get('src').value, /- \[x\]/);
        assert.equal(get('pass').value, pass);
        get('btn-new').click();
      }
      for (const id of ['pass', 'pass2', 'unlock-pass']) assert.equal(get(id).value, '');
      for (const id of ['unlock-err', 'edit-err', 'len']) assert.equal(get(id).textContent, '');
    });
  }
});

test('別文書・形式エラー・直接の #import への遷移で、前の入力を消去する', async (t) => {
  const plain = await encode('# 公開文書');
  const locked = await encode('# 秘密', 'passphrase');
  const window = await open(t, plain);
  const { document, location } = window;
  const get = (id) => document.getElementById(id);
  await until(() => !get('btn-edit').hidden);
  get('btn-edit').click();
  get('pass').value = get('pass2').value = 'old password';
  get('edit-err').textContent = 'old error';
  location.hash = locked;
  await until(() => !get('unlock').hidden);
  assert.equal(get('btn-edit').hidden, true);
  assert.equal(get('pass').value, '');
  assert.equal(get('pass2').value, '');
  get('unlock-pass').value = 'old unlock password';
  location.hash = 'invalid';
  await until(() => get('doc').textContent.includes('形式が不正'));
  assert.equal(get('btn-edit').hidden, true);
  assert.equal(get('unlock-pass').value, '');
  get('btn-edit').click();
  get('btn-gen').click();
  assert.equal(location.hash, '#invalid');
  location.hash = 'import';
  await until(() => /取り込み元のウィンドウ/.test(get('status').textContent));
  assert.equal(get('edit').hidden, false);
  window.dispatchEvent(new window.MessageEvent('message', {
    source: null, origin: 'https://source.example.test', data: { type: 'mdmark-import', text: 'no opener' },
  }));
  assert.equal(get('src').value, '');
});

test('取り込み待機の離脱で受信を終了し、サイズ超過は描画前に拒否する', async (t) => {
  for (const action of ['oversize', 'new', 'generate', 'hashchange']) {
    await t.test(action, async (child) => {
      const opener = { postMessage() {} };
      let prompts = 0;
      const window = await open(child, 'import', (win) => {
        win.opener = opener;
        win.confirm = () => { prompts++; return true; };
      });
      const get = (id) => window.document.getElementById(id);
      const send = (data) => window.dispatchEvent(new window.MessageEvent('message', {
        source: opener, origin: 'https://source.example.test', data,
      }));
      send(null);
      send({ type: 'mdmark-import', text: 42 });
      assert.match(get('status').textContent, /待機中/);
      if (action === 'oversize') {
        send({ type: 'mdmark-import', text: '日'.repeat(350000) });
        assert.match(get('status').textContent, /1 MiB/);
        assert.equal(window.location.hash, '');
  assert.equal(window.location.pathname, mountPath);
      } else if (action === 'hashchange') {
        window.location.hash = 'invalid';
        await until(() => !get('view').hidden);
      } else {
        get(action === 'new' ? 'btn-new' : 'btn-gen').click();
        if (action === 'generate') await until(() => /^#v1/.test(window.location.hash));
      }
      send({ type: 'mdmark-import', text: 'late message' });
      assert.equal(prompts, 0);
      assert.equal(get('src').value, '');
    });
  }
});

test('本文の秘密マスクだけを描画し、コード・リンク先・表の構文を保つ', async (t) => {
  const text = [
    '表示 ||**秘密**||', '', '~~~', '||チルダ||', '```', '~~~', '', '    ||字下げ||',
    '', '``||インライン||``', '', '[リンク](https://example.test/||path||)',
    '', '| A | B | C |', '|---|---|---|', '| a || c |',
    '', '||<img src="https://example.test/image" onerror="alert(1)">||',
  ].join('\n');
  const window = await open(t, await encode(text));
  const doc = window.document.getElementById('doc');
  await until(() => doc.querySelector('table'));
  assert.deepEqual([...doc.querySelectorAll('.secret')].map((el) => el.textContent), ['秘密', '']);
  assert.equal(doc.querySelector('.secret strong').textContent, '秘密');
  assert.deepEqual([...doc.querySelectorAll('code')].map((el) => el.textContent.trim()),
    ['||チルダ||\n```', '||字下げ||', '||インライン||']);
  assert.equal(decodeURIComponent(doc.querySelector('a').getAttribute('href')), 'https://example.test/||path||');
  assert.deepEqual([...doc.querySelectorAll('td')].map((el) => el.textContent), ['a', '', 'c']);
  assert.equal(doc.querySelector('img').hasAttribute('onerror'), false);
});

test('同梱 Marked のフェンス・タブ・空ラベル判定とタスクの位置が一致する', async (t) => {
  const text = [
    '````', '```', '- [ ] フェンス', '````', '', '- [ ]', '', '- [ ]\t', '',
    '- [ ]', '  継続行', '', '10) [X] 番号', '', '> +\t[ ] 引用', '', '*   [ ] 空白',
  ].join('\n');
  const window = await open(t, await encode(text));
  const original = window.location.hash;
  const doc = window.document.getElementById('doc');
  const boxes = await until(() => doc.querySelectorAll('input').length && [...doc.querySelectorAll('input')]);
  assert.equal(boxes.length, 3);
  assert.ok(boxes.every((box) => !box.disabled));
  boxes.forEach((box) => box.click());
  await until(() => original !== window.location.hash);
  assert.equal(await decode(window.location.hash),
    text.replace('[X] 番号', '[ ] 番号').replace('[ ] 引用', '[x] 引用').replace('[ ] 空白', '[x] 空白'));
});

test('コピーの成功・失敗後はラベルだけを戻し、後からクリップボードに触れない', async (t) => {
  let fail = false;
  const writes = [];
  const window = await open(t, await encode('インライン `copy me`'), (win) => {
    Object.defineProperty(win.navigator, 'clipboard', { value: {
      writeText: async (text) => {
        writes.push(text);
        if (fail) throw new Error('write denied');
      },
    } });
  });
  const button = await until(() => window.document.querySelector('#doc button.cp'));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const expected of ['✓', '失敗']) {
    button.click();
    await Promise.resolve();
    assert.equal(button.textContent, expected);
    t.mock.timers.tick(35000);
    assert.equal(button.textContent, 'コピー');
    fail = true;
  }
  assert.deepEqual(writes, ['copy me', 'copy me']);
});

test('ブックマークレットは正しい送信元の準備通知にだけ応答し、出典のクエリとハッシュを除く', () => {
  const { window } = new JSDOM('<title>出典</title><p>選択範囲</p><a id="bm"></a><textarea id="code"></textarea>', {
    url: 'https://source.example.test/page?name=value#section',
    runScripts: 'outside-only',
  });
  try {
    window.eval(read('bookmarklet.js'));
    const range = window.document.createRange();
    range.selectNodeContents(window.document.querySelector('p'));
    window.getSelection().addRange(range);
    const sent = [];
    const popup = { postMessage: (data, origin) => sent.push({ data, origin }) };
    window.open = () => popup;
    window.eval(window.document.getElementById('bm').getAttribute('href').slice('javascript:'.length));
    const notify = (origin) => window.dispatchEvent(new window.MessageEvent('message', {
      source: popup, origin, data: { type: 'mdmark-ready' },
    }));
    notify('https://other.example.test');
    assert.equal(sent.length, 0);
    notify(window.location.origin);
    notify(window.location.origin);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].origin, window.location.origin);
    assert.match(sent[0].data.text, /https:\/\/source.example.test\/page\n$/);
    assert.doesNotMatch(sent[0].data.text, /name=value|#section/);
  } finally {
    window.close();
  }
});

test('大量の候補がある文書では再パースを打ち切り、編集画面で変更できる', async (t) => {
  let calls = 0;
  const text = '# 大きな文書\n\n' + '- [ ] task\n'.repeat(3000) + '\n`' + 'x'.repeat(400000) + '`';
  const window = await open(t, await encode(text), (win) => {
    const lexer = win.marked.lexer;
    win.marked = { ...win.marked, lexer: (...args) => {
      calls++;
      return lexer(...args);
    } };
  });
  const get = (id) => window.document.getElementById(id);
  await until(() => !get('btn-edit').hidden);
  const boxes = [...get('doc').querySelectorAll('input')];
  assert.equal(calls, 1);
  assert.equal(boxes.length, 3000);
  assert.ok(boxes.every((box) => box.disabled));
  assert.match(get('status').textContent, /編集画面で変更/);
});

test('ツールバーと Enter が大文字 X のチェック済みタスクを認識する', async (t) => {
  const window = await open(t, '');
  const input = window.document.getElementById('src');
  input.value = '- [X] item';
  input.setSelectionRange(input.value.length, input.value.length);
  input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
  assert.equal(input.value, '- [X] item\n- [ ] ');
  input.value = '- [X] item';
  input.select();
  window.document.querySelector('[data-act="task"]').click();
  assert.equal(input.value, 'item');
});

test('表のマスクはパイプのエスケープでセルを保ち、ツールバーも表用の構文を入れる', async (t) => {
  const window = await open(t, '');
  const { document } = window;
  const src = document.getElementById('src');
  const wrap = document.querySelector('[data-act="secret"]');
  const table = '| A | B |\n|---|---|\n| a | 秘密 |';
  src.value = table;
  src.setSelectionRange(table.indexOf('秘密'), table.indexOf('秘密') + '秘密'.length);
  wrap.click();
  const escaped = String.raw`| a | \|\|秘密\|\| |`;
  assert.ok(src.value.endsWith(escaped));
  const preview = document.getElementById('preview');
  assert.deepEqual([...preview.querySelectorAll('td')].map((cell) => cell.textContent), ['a', '秘密']);
  assert.equal(preview.querySelector('td:nth-child(2) > .secret').textContent, '秘密');
  wrap.click();
  assert.equal(src.value, table);

  src.value = table.replace('秘密', '||秘密||');
  src.dispatchEvent(new window.Event('input'));
  assert.equal(preview.querySelector('td:nth-child(2)').textContent, '');
  assert.equal(preview.querySelector('.secret'), null);
});
