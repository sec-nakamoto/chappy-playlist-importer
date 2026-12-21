# Personal tier API

## 外部レビュー提供情報（2026-12-19）
[12月8日改定](https://developer.spotify.com/personal/blog/2026-12-08-updates-to-spotify-for-developers)後の[Personal tier](https://developer.spotify.com/personal/documentation/web-api/concepts/access-tiers)を前提とする。個人・非商用、所有者Premium。アカウント単位の[クォータ](https://developer.spotify.com/personal/documentation/web-api/concepts/rate-limits-personal)の具体値は非公開。QUOTA_EXCEEDEDは停止、429はRetry-Afterを尊重。書込再送なし。
[リファレンス](https://developer.spotify.com/personal/documentation/web-api/reference)に基づく提供契約（基点 https://api.spotify.com/v1）。

- GET /me で本人ID、GET /me/playlists で一覧。owner.idと比較する。
- [GET /tracks/{id}](https://developer.spotify.com/personal/documentation/web-api/reference/get-track) は外部レビューでPersonal tier公式リファレンスへの掲載を確認済み。URL・URIから抽出したIDに使用。
- GET /search はtype=track、artistとtrack、limit=5。v1.1では下記の追加条件を使用。
- POST /me/playlists はname、description、public。
- GET /playlists/{id}/items はitems内のitemを優先。両一覧ともoffsetで続き取得。
- POST /playlists/{id}/items はurisを最大100件ずつ末尾へ追加。
- [権限](https://developer.spotify.com/personal/documentation/web-api/concepts/scopes)はplaylist-read-private、playlist-modify-private、playlist-modify-public。

## 当環境での確認範囲
公式サイトへの接続はプロキシ403。上記は独自確認していない。GET /tracks/{id}を含め、実Client IDでの疎通は未実施。利用不可なら行を未確定にし、Artist - Titleでの再検索を案内する。実際のID、権限、レスポンス、利用条件と帰属表示要件は公開前に要確認。モックはSpotify疎通の証明にならない。

## v1.1 Personal tier（2026-12-21）

依頼者提供の2026年12月調査を採用。こちらでの公式資料再取得はプロキシ403。実際のClient IDでの追加フィールド、追加ユーザー、エラー応答は要実機確認。

- [Search](https://developer.spotify.com/personal/documentation/web-api/reference/search) と [12月変更](https://developer.spotify.com/personal/documentation/web-api/references/changes/december-2026)：任意のalbumフィルタ、best_match=trueを追加。limit範囲1〜10のうち5を維持。最適候補は返却された曲のIDと照合できた場合のみ利用。未知の形式は無視し、400時は追加パラメータを外して1回だけ検索する。external_ids.isrcは非推奨フィールド配下のため取得を前提としない。追加の曲詳細問い合わせはしない。
- [現在のユーザー](https://developer.spotify.com/personal/documentation/web-api/reference/get-current-users-profile)：接続後と送信前にGET /me。使用するのはidとdisplay_nameのみ。3スコープのまま。プレイリスト一覧には接続時のIDを再利用する。
- [User Management](https://developer.spotify.com/personal/documentation/web-api/concepts/user-management) と [Access tiers](https://developer.spotify.com/personal/documentation/web-api/concepts/access-tiers)：所有者に加え登録ユーザー最大5名。OAuth成功後もAPIで403になり得る。未登録を示す英語メッセージやreasonは推定パターン。一般の403を未登録とは断定しない。QUOTA_EXCEEDEDを優先する。
