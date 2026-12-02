# CLAUDE.md（geo：地図の表示側）

## このリポジトリは表示側。データの生成元は別のアプリ

地図に出すデータ（`castle.js` `michi.js` `manhole.js` `mhcard.js` `pokemon.js` `data.js`）は、
このリポジトリでは作らない。別フォルダのアプリが生成して、ここへ直接書き出す。

| データ | 生成元（フォルダ） | 備考 |
|---|---|---|
| 城・道の駅・マンホール・マンホールカード・ポケふた・食べログ | `D:\work\GetTabelog`（C# のスクレイプアプリ） | `appsettings.json` の `OutputDir` がこのリポジトリを指す |
| 家臣団（`retainers/`） | `D:\work\SamuraiRetainers` | `.assetsignore` の記述による |

### 依頼の読み方
- 「データを取得・生成・マージしたい」「スクレイプ（取得）側を直したい」「データの項目を増やしたい」は、
  **生成元のアプリを直す依頼**として扱う。ユーザーにフォルダを指定させない。
- 生成元のフォルダが作業対象に入っていなければ、`request_directory` で追加を依頼する。
- 城の工程（①〜⑥）を案内・実行する前に、`D:\work\GetTabelog\CLAUDE.md` と
  `D:\work\GetTabelog\CASTLE_PIPELINE.md` を開き直す（そちらの規則）。
- 生成物（`castle.js` など）はこのリポジトリのマスター。データの更新はここでコミットする。

### 表示側を直す依頼
`src/app/` の部品を直し、`python tools/build_app_js.py` で `app.js` を作る（`app.js` を直接編集しない）。
