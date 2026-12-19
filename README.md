# CHAPPY Playlist Importer

選曲したテキストをSpotifyのプレイリストにまとめて登録する非公式の個人用ツールです。静的HTML、CSS、JavaScriptだけで動きます。現在は公開前のレビュー段階です。Spotifyとの実通信は未検証です。

## 使い方（公開後）

1. [公開予定ページ](https://sec-nakamoto.github.io/chappy-playlist-importer/)で「Spotify に接続」を選び、権限を確認します。所有者PremiumのPersonal tierを想定しています。
2. 1行1曲で貼り付け、「曲を照合する」を押します。次の形式を混在できます。下のIDは書式例です。

```text
DUSTCELL - CULT
BIN - チルドレン
TOOBOE - 錠剤
Reol - 第六感
理芽 - 食虫植物
https://open.spotify.com/track/0123456789ABCDEFGHIJKL
spotify:track:0123456789ABCDEFGHIJKL
```

3. 候補をアルバム名やSpotifyリンクで確認します。直接指定も手動で選択します。候補は最大5件です。見つからなければ正式名称や版名を指定して再検索、または除外できます。
4. 新規なら名前を入力します。初期設定は非公開です。既存なら本人所有の追加先を選びます。同一URIは既定で除外します。
5. 対象、対象外、公開範囲を確認し、チェックして登録します。結果をコピーし、リンクからSpotifyで開けます。

成功した曲は再送しません。結果不明の曲はSpotifyで作成先・末尾・曲順を確認し、未登録が確認できるまで再送しないでください。失敗した曲は原因解消後、未送信の曲は前の曲の状況確認後に登録できます。途中まで追加された場合は一覧をコピーし、入力に戻って未登録分だけを残し、同じ既存リストを選択してください。クォータ超過時は操作を中断してください。

## データと利用上の制約

音楽情報はSpotifyにだけ問い合わせます。AIへの転送、学習、解析は行いません。トークンはメモリのみで、再読込後は再接続が必要です。認証遷移用の入力・名前・説明とPKCE情報はタブ内に一時保存し、復帰時に削除します。結果不明時には確認用フラグが残ります。同じPagesオリジンの別プロジェクトからタブ内の保存内容を読める制約があります。機密情報を入力しないでください。ログアウトはアプリ側の切断です。連携の取り消しはSpotifyのアカウント設定で行います。

## 開発・テスト

リポジトリ直下で実行します。ビルド、npm install、Client Secretは不要です。

- Node.js 24で `node --test` を実行します。
- `python3 -m http.server 8000 --bind 127.0.0.1` で静的表示を確認できます。ローカルでの実認証と書込は無効です。
- 任意のブラウザ試験はPython版Playwrightと /usr/bin/chromium がある環境で `python3 tests/browser.py` を実行します。サーバー不要で全リクエストをモックします。

## 公開方法（別途承認後）

DashboardのClient IDとRedirect URIを src/auth.js に照合し、規約・帰属表示と[公開前の未確認項目](docs/STATUS.md)を確認します。Pages設定はmainのルート配信です。**mainへのマージで自動公開され得ます。** 公開承認後のみPRをマージし、Pagesのビルド結果と[受入手順](docs/TEST_PLAN.md)のT10、T11を確認します。

[要求](docs/REQUIREMENTS.md) · [API](docs/API.md) · [設計](docs/DESIGN.md) · [計画](docs/PLAN.md) · [開発ルール](AGENTS.md)
