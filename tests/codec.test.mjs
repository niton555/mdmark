import test from 'node:test';
import assert from 'node:assert/strict';
import { encode, decode, parse, CodecError, b64uEncode, b64uDecode, MAX_DOCUMENT_BYTES } from '../site/codec.js';
import { sanitize } from '../site/sanitize.js';
import { JSDOM } from 'jsdom';
import { createCipheriv, pbkdf2Sync } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { readFileSync } from 'node:fs';

const purify = readFileSync(new URL('../site/vendor/purify.min.js', import.meta.url), 'utf8');
function createDOMPurify() {
  const { window } = new JSDOM('', { runScripts: 'outside-only' });
  window.eval(purify);
  return window.DOMPurify;
}

const samples = ['', 'hello', '日本語のテキスト 😀🎉\n| a | b |\n|---|---|\n| 1 | 2 |', 'x'.repeat(200000)];

test('平文の往復', async () => {
  for (const s of samples) assert.equal(await decode('#' + await encode(s)), s);
});
test('暗号化の往復', async () => {
  for (const s of samples.slice(0, 3)) assert.equal(await decode(await encode(s, 'pass-ワード'), 'pass-ワード'), s);
});
test('誤パスフレーズ', async () => {
  const u = await encode('secret', 'right');
  await assert.rejects(decode(u, 'wrong'), (e) => e.code === 'passphrase');
  await assert.rejects(decode(u), (e) => e.code === 'passphrase');
});
test('壊れたpayload / 未知バージョン', async () => {
  await assert.rejects(decode('v1.p.@@@'), (e) => e.code === 'format');
  await assert.rejects(decode('v1.p.AAAA'), (e) => e instanceof CodecError);
  await assert.rejects(decode('v1.e.AAAA', 'x'), (e) => e.code === 'format');
  await assert.rejects(decode('v9.p.AAAA'), (e) => e.code === 'version');
  await assert.rejects(decode('garbage'), (e) => e.code === 'format');
  assert.equal(parse('').empty, true);
});
test('暗号文改ざんを検出', async () => {
  const u = await encode('secret', 'pw');
  const t = u.slice(0, -3) + (u.endsWith('AAA') ? 'BBB' : 'AAA');
  await assert.rejects(decode(t, 'pw'), (e) => e.code === 'passphrase');
});
test('XSSの無害化', () => {
  const DOMPurify = createDOMPurify();
  const out = sanitize(DOMPurify,
    '<script>alert(1)</script><img src=x onerror=alert(1)><a href="javascript:alert(1)">x</a><img src="https://e.com/a.png"><svg onload=alert(1)></svg><b>ok</b>');
  assert.ok(!/script|onerror|javascript:|onload|<svg/i.test(out), out);
  assert.match(out, /<b>ok<\/b>/);
});
test('タスクリストのチェックボックスは残し、他のinputは除去', () => {
  const DOMPurify = createDOMPurify();
  const out = sanitize(DOMPurify, '<ul><li><input checked="" disabled="" type="checkbox" onclick="x()"> a</li></ul><input type="text" value="x"><input type="password">');
  assert.match(out, /<input[^>]*type="checkbox"/);
  assert.match(out, /checked/);
  assert.ok(!/onclick|type="text"|password/.test(out), out);
});

test('長さが 4n+1 の base64url は形式エラー', async () => {
  for (const mode of ['p', 'e']) {
    await assert.rejects(decode('v1.' + mode + '.AAAAA'), (error) =>
      error instanceof CodecError && error.code === 'format');
  }
});

test('UTF-8 で 1 MiB まで往復でき、超過は生成と展開の両方で拒否する', async () => {
  const text = '日'.repeat(Math.floor(MAX_DOCUMENT_BYTES / 3)) + 'a';
  assert.equal(await decode(await encode(text)), text);
  await assert.rejects(encode(text + 'a'), { code: 'size' });
  const bytes = new Uint8Array(MAX_DOCUMENT_BYTES + 1);
  const compressed = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const payload = b64uEncode(new Uint8Array(await new Response(compressed).arrayBuffer()));
  await assert.rejects(decode('v1.p.' + payload), { code: 'size' });
});

test('v1 の空ペイロード・不正文字・不正 UTF-8 を形式エラーにする', async () => {
  for (const payload of ['', 'AA=', 'aa+a', 'aa/a', 'aa a', b64uEncode(deflateRawSync(Buffer.of(255)))]) {
    await assert.rejects(decode('v1.p.' + payload), { code: 'format' });
  }
  await assert.rejects(decode('v1.e.', 'pass'), { code: 'format' });
  await assert.rejects(decode('v1.e.' + b64uEncode(Buffer.alloc(43)), 'pass'), { code: 'format' });
  await assert.rejects(decode('v1.e.' + b64uEncode(Buffer.alloc(44)), 'pass'), { code: 'passphrase' });
  for (const length of [1, 2, 3]) {
    const bytes = new Uint8Array(length).fill(123);
    assert.deepEqual(b64uDecode(b64uEncode(bytes)), bytes);
  }
});

test('巨大な URL ペイロードは Base64 のデコード前に拒否する', async () => {
  await assert.rejects(decode('v1.e.' + 'A'.repeat(3 * MAX_DOCUMENT_BYTES), 'pass'), { code: 'size' });
});

test('旧形式の暗号化文書でも、本文上限を展開中に検出する', async () => {
  const pass = 'test phrase';
  const salt = Buffer.alloc(16, 1);
  const iv = Buffer.alloc(12, 2);
  const key = pbkdf2Sync(pass, salt, 600000, 32, 'sha256');
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const packed = deflateRawSync(Buffer.alloc(12 * MAX_DOCUMENT_BYTES, 97));
  const bytes = Buffer.concat([salt, iv, cipher.update(packed), cipher.final(), cipher.getAuthTag()]);
  const fragment = 'v1.e.' + b64uEncode(bytes);
  await assert.rejects(decode(fragment, pass), { code: 'size' });
  await assert.rejects(decode(fragment, 'wrong pass'), { code: 'passphrase' });
});
