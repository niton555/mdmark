import test from 'node:test';
import assert from 'node:assert/strict';
import { toTable, emptyTable } from '../site/editor.js';

test('TSV(Excel貼り付け)を表に変換', () => {
  assert.equal(toTable('名前\t年齢\n太郎\t20'), '| 名前 | 年齢 |\n| --- | --- |\n| 太郎 | 20 |');
});
test('CSV引用符とパイプのエスケープ', () => {
  assert.equal(toTable('a,b\n"x,y",z|w'), '| a | b |\n| --- | --- |\n| x,y | z\\|w |');
});
test('列数が不揃いな行を補完', () => {
  assert.equal(toTable('a\tb\tc\n1'), '| a | b | c |\n| --- | --- | --- |\n| 1 |  |  |');
});
test('既存のMarkdown表は区切り行を重複させない', () => {
  const t = '| a | b |\n| --- | --- |\n| 1 | 2 |';
  assert.equal(toTable(t), t);
});
test('空表の生成', () => {
  assert.equal(emptyTable(2, 1), '| 見出し1 | 見出し2 |\n| --- | --- |\n|  |  |');
  assert.equal(toTable(''), '');
});
test('空白区切り(日本語ヘッダー)を表に変換', () => {
  assert.equal(toTable('事業者ID 事業者名\n1 那覇バス\n2 琉球バス交通'),
    '| 事業者ID | 事業者名 |\n| --- | --- |\n| 1 | 那覇バス |\n| 2 | 琉球バス交通 |');
});
test('空白区切りで余りは最終列へ連結', () => {
  assert.equal(toTable('名前 備考\n太郎 よく 食べる'), '| 名前 | 備考 |\n| --- | --- |\n| 太郎 | よく 食べる |');
});
