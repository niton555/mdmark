import test from 'node:test';
import assert from 'node:assert/strict';
import { encode, decode, parse, CodecError } from '../site/codec.js';
import { sanitize } from '../site/sanitize.js';
import { JSDOM } from 'jsdom';
import createDOMPurify from 'dompurify';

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
  const DOMPurify = createDOMPurify(new JSDOM('').window);
  const out = sanitize(DOMPurify,
    '<script>alert(1)</script><img src=x onerror=alert(1)><a href="javascript:alert(1)">x</a><img src="https://e.com/a.png"><svg onload=alert(1)></svg><b>ok</b>');
  assert.ok(!/script|onerror|javascript:|onload|<svg/i.test(out), out);
  assert.match(out, /<b>ok<\/b>/);
});
test('タスクリストのチェックボックスは残し、他のinputは除去', () => {
  const DOMPurify = createDOMPurify(new JSDOM('').window);
  const out = sanitize(DOMPurify, '<ul><li><input checked="" disabled="" type="checkbox" onclick="x()"> a</li></ul><input type="text" value="x"><input type="password">');
  assert.match(out, /<input[^>]*type="checkbox"/);
  assert.match(out, /checked/);
  assert.ok(!/onclick|type="text"|password/.test(out), out);
});
