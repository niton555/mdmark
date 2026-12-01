import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { decode } from '../site/codec.js';

const read = (file) => readFileSync(new URL('../site/' + file, import.meta.url), 'utf8');
const version = new URL(new JSDOM(read('index.html')).window.document.querySelector('script[type=module]').getAttribute('src'), 'https://example.test/').search;
for (const mount of ['/', '/mdmark/', '/a/b/']) {
  const base = 'https://niton555.github.io' + mount;
  test(`公開ファイルの相対参照と CSP メタタグを保持する (${mount})`, () => {
    for (const file of ['index.html', 'bookmarklet.html']) {
      const { window } = new JSDOM(read(file), { url: base + file });
      try {
        const { document } = window;
        const csp = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
        assert.equal(csp.content, "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; base-uri 'none'; form-action 'none'");
        const referrer = document.querySelector('meta[name="referrer"]');
        assert.equal(referrer.content, 'no-referrer');
        const navigation = document.querySelector(file === 'index.html' ?
          'a[href="bookmarklet.html"]' : 'a[href="./"]');
        assert.equal(navigation.href, base + (file === 'index.html' ? 'bookmarklet.html' : ''));
        for (const node of document.querySelectorAll('script[src], link[rel="stylesheet"]')) {
          const resource = new URL(node.src || node.href);
          for (const policy of [csp, referrer]) {
            assert.ok(policy.compareDocumentPosition(node) & window.Node.DOCUMENT_POSITION_FOLLOWING);
          }
          assert.equal(resource.search, version);
          assert.equal(resource.origin, new URL(base).origin);
          assert.ok(resource.pathname.startsWith(mount));
          assert.ok(existsSync(new URL('../site/' + resource.pathname.slice(mount.length), import.meta.url)));
        }
      } finally { window.close(); }
    }
  });

  test(`外部ページからのブックマークレットが公開パスを維持する (${mount})`, () => {
    const options = { runScripts: 'outside-only' };
    const page = new JSDOM(read('bookmarklet.html'), { ...options, url: base + 'bookmarklet.html?x=1#top' }).window;
    const source = new JSDOM('<title>Source</title><p>選択された本文</p>', {
      ...options, url: 'https://source.example.test/item?private=test#position',
    }).window;
    try {
      page.eval(read('bookmarklet.js'));
      const range = source.document.createRange();
      range.selectNodeContents(source.document.querySelector('p'));
      source.getSelection().addRange(range);
      const messages = [];
      const popup = { postMessage: (data, origin) => messages.push({ data, origin }) };
      const opens = [];
      source.open = (url) => { opens.push(url); return popup; };
      source.eval(page.document.getElementById('bm').getAttribute('href').slice('javascript:'.length));
      assert.deepEqual(opens, [base + '#import']);
      const notify = (origin) => source.dispatchEvent(new source.MessageEvent('message', {
        source: popup, origin, data: { type: 'mdmark-ready' },
      }));
      notify(source.location.origin);
      assert.equal(messages.length, 0);
      notify(new URL(base).origin);
      notify(new URL(base).origin);
      assert.equal(messages.length, 1);
      assert.equal(messages[0].origin, new URL(base).origin);
      assert.match(messages[0].data.text, /選択された本文[\s\S]*https:\/\/source.example.test\/item\n$/);
    } finally { page.close(); source.close(); }
  });
}

test('公開エントリと静的 import が同じキャッシュ識別子を使用する', () => {
  assert.match(version, /^\?v=[a-z0-9.-]+$/i);
  const imports = [...read('app.js').matchAll(/from '(\.\/[^']+)'/g)].map((match) => match[1]);
  assert.equal(imports.length, 4);
  const app = new URL('../site/app.js', import.meta.url);
  for (const specifier of imports) {
    const resource = new URL(specifier, app);
    assert.equal(resource.search, version);
    assert.ok(existsSync(resource));
  }
});

test('旧コードで生成した平文・暗号化の v1 フラグメントを開ける', async () => {
  const fragments = [
    ['v1.p.ASEA3v8jIOW-k-adpeOBruaWh-abuAotIFt4XSDjgr_jgrnjgq8', ''],
    ['v1.e.yP9OLPGghsTlWtRGJdsFgDhBhipn-W0FZfpSaLJoKuhUQWjDos8sHOeuD7vBZTlg-RGCfQiUennejpXXbawOQbBeVF8YWY7-5RW80MjdhlyKHw', 'test phrase'],
  ];
  for (const [fragment, pass] of fragments) {
    for (const base of ['https://niton555.github.io/mdmark/', 'https://md.sleepdragserver.com/']) {
      assert.equal(await decode(new URL('#' + fragment, base).hash, pass), '# 従来の文書\n- [x] タスク');
    }
  }
});
