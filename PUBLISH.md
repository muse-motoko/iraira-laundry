# イライラ洗濯物 公開手順

公開 URL: https://muse-motoko.github.io/iraira-laundry/

## 構成
- `index.html` … 本体（OGP・Twitter カードのメタタグ入り。URL は上記の絶対 URL）
- `ogp.png` … シェア画像（1200x630）。`ogp.html` を自前描画で撮ったもの
- `ogp.html` … ogp.png の元画面（ゲーム画面 `index.html?shot=playing` をはめ込み）

## ogp.png の作り直し
```
chromium --headless --no-sandbox --hide-scrollbars --window-size=1200,630 \
  --virtual-time-budget=3000 --allow-file-access-from-files \
  --screenshot=ogp.png file://$PWD/ogp.html
```
日本語フォント（Noto Sans CJK JP など）が必要です。

## 公開手順（GitHub Pages）
1. `iraira-laundry/` 一式（`screenshot-*.png`・`test.js`・`PUBLISH.md` は公開に不要）を `muse-motoko.github.io` の公開リポジトリの `iraira-laundry/` に置く
2. Pages を有効にし、https://muse-motoko.github.io/iraira-laundry/ が開くことを確認
3. https://muse-motoko.github.io/iraira-laundry/ogp.png が表示されることを確認
4. シェア確認：X の Card Validator 相当、または LINE・Slack に URL を貼って画像とタイトルが出ることを確認（SNS は更新が遅れるので、出ない場合は URL 末尾に `?v=2` を付けて試す）

## 公開前チェック
- `node test.js` が全件通る（メタタグと個人情報の混入チェック含む）
- ページ内・ogp.png に実名・メール・ローカルパスがない（上記テストで自動確認）
