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
        if (response.status === 403) {
          const text = await response.text();
          try {
            data = JSON.parse(text);
          } catch {
            data = { message: text };
          }
        } else data = await response.json().catch(() => null);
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
      if (s === 403) {
        const reason = data?.error?.reason ?? data?.reason;
        const message =
          data?.error?.message ??
          data?.message ??
          (typeof data?.error === "string" ? data.error : "");
        if (
          [
            "USER_NOT_REGISTERED",
            "USER_NOT_WHITELISTED",
            "USER_NOT_ALLOWLISTED",
          ].includes(reason) ||
          /user (?:may not be|is not|not) (?:registered|approved|white[- ]?listed|allow[- ]?listed)/i.test(
            message,
          )
        )
          throw failure(
            "このSpotifyアカウントは、アプリの利用者として登録されていない可能性があります。アプリ管理者にお問い合わせください。",
            true,
            true,
          );
        throw failure("権限とアプリの利用条件を確認してください", true, true);
      }
      if (s === 400)
        throw Object.assign(
          failure("検索条件またはリクエストを確認してください", true),
          { status: s },
        );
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

export async function search(api, row, mode = "strict") {
  let page;
  if (row.id) {
    page = { items: [await api("/tracks/" + row.id)], total: 1 };
  } else {
    const q =
      "artist:" +
      row.artist +
      " track:" +
      row.title +
      (row.album ? " album:" + row.album : "");
    const path =
      "/search?" + new URLSearchParams({ type: "track", q, limit: 5 });
    let res;
    try {
      res = await api(path + "&best_match=true");
    } catch (error) {
      if (error.status !== 400) throw error;
      res = await api(path);
    }
    const best = res.best_match ?? res.tracks.best_match;
    const hit = Array.isArray(best) ? best[0] : (best?.items?.[0] ?? best);
    const bestId =
      typeof hit === "string"
        ? hit
        : (hit?.id ?? hit?.item?.id ?? hit?.track?.id);
    page = { ...res.tracks, bestId: validId(bestId) ? bestId : null };
  }
  return { page, ...match(row, page, mode) };
}

export async function profile(api) {
  const me = await api("/me");
  if (typeof me.id !== "string" || !me.id.trim())
    throw Error("本人確認ができません");
  return {
    id: me.id,
    name:
      (typeof me.display_name === "string" && me.display_name.trim()) || me.id,
  };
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
export async function owned(api, account) {
  const me = account ?? (await profile(api));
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
