# mdmark

ブックマークのURLに文章・表を埋め込み、開くとMarkdownで表示する静的ツールです。
本文はURLの `#` 以降にだけ入るため、サーバーには送られません（サーバー側にDBもありません）。

- URL形式: `#v1.p.<payload>`（平文: UTF-8 → deflate-raw → base64url）/ `#v1.e.<payload>`（暗号化: AES-GCM-256、鍵はPBKDF2-SHA256 600,000回でパスフレーズから導出）
- GFMテーブル、コード/表のコピーボタン、`||秘密||` のマスク、タスクリスト（閲覧中にチェックするとURLが更新されます）
- 書式ツールバー、表の挿入と変換（TSV/CSV/空白区切り/Excel貼り付け）
- ブックマークレット（選択範囲をMarkdown化して編集画面へ）
- 外部CDN不使用（marked と DOMPurify を `site/vendor/` に同梱）。描画結果は DOMPurify でサニタイズし、CSP を設定しています

## 使い方
`site/` を静的ホスティングに置くだけです（GitHub Pages ではこのリポジトリの `site/` を公開）。

## 注意
- 暗号化したURLでも、パスフレーズが弱いとオフライン総当たりで破られます。
- URLが長いと、ブックマーク同期や共有で切れることがあります（目安: 数千字まで）。
- 本格的なパスワード管理には、Bitwarden/Vaultwarden などの専用ツールを使ってください。

## テスト
`node --test tests/`（`jsdom` と `dompurify` が必要）
