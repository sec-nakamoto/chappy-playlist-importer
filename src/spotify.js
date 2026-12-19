import { validId, match } from "./core.js";

export function client(
  auth,
  notify,
  request = fetch,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
) {
  let blockedUntil = 0;
  return async function api(path, body) {
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      const wait = blockedUntil - Date.now();
      if (wait > 0)
        throw failure(
          "利用制限中。あと" + Math.ceil(wait / 1000) + "秒",
          true,
          true,
        );
      const token = await auth.access();
      let response, data;
      try {
        response = await request("https://api.spotify.com/v1" + path, {
          method: body ? "POST" : "GET",
          redirect: "error",
          signal: AbortSignal.timeout(20000),
          headers: {
            Authorization: "Bearer " + token,
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          body: JSON.stringify(body),
        });
        data = await response.json().catch(() => null);
      } catch {
        if (body || attempt >= 2)
          throw failure("通信エラー。接続を確認してください");
        await sleep(1000 * 2 ** attempt);
        continue;
      }
      if (response.ok && data) return data;
      const s = response.status;
      if ((data?.error?.reason ?? data?.reason) === "QUOTA_EXCEEDED")
        throw failure(
          "アカウントのクォータを超えました。時間を置いてください",
          true,
          true,
        );
      if (s === 401) {
        if (!body && !refreshed) {
          refreshed = true;
          await auth.access(true);
          continue;
        }
        auth.clear();
        throw failure("認証切れ。再接続してください", true, true);
      }
      if (s === 429 || s >= 500) {
        const seconds =
          s === 429 && Number(response.headers.get("Retry-After")) > 0
            ? Number(response.headers.get("Retry-After"))
            : 2 ** attempt;
        if (s === 429) blockedUntil = Date.now() + seconds * 1000;
        if (body || attempt >= 2 || seconds > 60)
          throw failure(
            s === 429
              ? "利用制限。" + seconds + "秒以上お待ちください"
              : "Spotify サーバーエラー",
            s === 429,
            true,
          );
        notify(seconds + "秒後に再試行します");
        await sleep(seconds * 1000);
        blockedUntil = 0;
        continue;
      }
      if (s === 403)
        throw failure("権限とアプリの利用条件を確認してください", true, true);
      throw failure(
        "Spotify API エラー（" + s + "）",
        s >= 400 && s < 500 && s !== 408,
      );
    }
  };
}
function failure(message, rejected = false, stop = false) {
  return Object.assign(Error(message), { rejected, stop });
}

export async function search(api, row) {
  if (row.id) {
    const track = await api("/tracks/" + row.id);
    return match(row, { items: [track], total: 1 });
  }
  const q = "artist:" + row.artist + " track:" + row.title;
  const res = await api(
    "/search?" + new URLSearchParams({ type: "track", q, limit: 5 }),
  );
  return match(row, res.tracks);
}

async function pages(api, path) {
  const all = [];
  for (;;) {
    const page = await api(path + "?limit=50&offset=" + all.length);
    if (!Array.isArray(page.items) || (!page.items.length && page.next))
      throw Error("一覧を取得できません");
    all.push(...page.items);
    if (!page.next) {
      if (page.total !== all.length)
        throw Error("一覧が変化しました。再取得してください");
      return all;
    }
  }
}
export async function owned(api) {
  const me = await api("/me");
  if (typeof me.id !== "string" || !me.id) throw Error("本人確認ができません");
  return (await pages(api, "/me/playlists")).filter(
    (p) =>
      validId(p?.id) && p.owner?.id === me.id && typeof p.public === "boolean",
  );
}
export async function existing(api, id) {
  return (await pages(api, "/playlists/" + id + "/items")).flatMap((entry) => {
    const t = entry && ("item" in entry ? entry.item : entry.track);
    if (t?.type === "episode") return [];
    if (!t || t.is_local || !validId(t.id) || t.uri !== "spotify:track:" + t.id)
      throw Error(
        "重複を判定できない項目があります。Spotify で内容を確認してください",
      );
    return [t.uri];
  });
}
