# mdmark の回帰テスト

Node.js 22.20 以降の 22 系、または 24 以降でリポジトリ直下から実行します。

```sh
npm install
npm test
MDMARK_MOUNT=/mdmark/ node tests/app.test.mjs
MDMARK_MOUNT=/mdmark/index.html node tests/app.test.mjs
```

テストは開発依存の jsdom と、`site/vendor/` の配布コードを使います。GitHub Pages の公開ディレクトリには `site/` の内容を使用します。

表のセルで秘密マスクを使う場合は `\|\|秘密\|\|` と書きます。エスケープしていないパイプは GFM のセル区切りになるので、既存文書の表に書かれた `||…||` はエスケープを追加してください。

静的ファイルを更新するときは、両方の HTML のアセット参照と `site/app.js` の相対 import の `?v=` を同じ新しい値に更新してください。Pages の実応答ヘッダーと CSP の強制は実ブラウザで確認します。
