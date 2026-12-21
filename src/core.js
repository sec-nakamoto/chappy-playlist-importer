import { validId } from "./match.js";
export function parse(text) {
  return text
    .split(/\r\n?|\n/)
    .map((line, i) => {
      const raw = line.trim();
      const id =
        raw.match(/^spotify:track:(\w+)$/)?.[1] ??
        raw.match(
          /^https:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/(\w+)\/?(?:[?#]\S*)?$/,
        )?.[1];
      // Only spaced separators are structural. Escape literal separators as \| and \-.
      const [song, ...albums] = raw.split(/\s+\|\s+/);
      const [artist, ...titles] = song.split(/\s+-\s+/);
      const unescapeField = (value) => value.replace(/\\([|-])/g, "$1");
      const title = unescapeField(titles.join(" - "));
      const album = unescapeField(albums.join(" | "));
      const valid =
        validId(id) || (!!title && !/^(spotify:|https?:)/i.test(raw));
      return {
        line: i + 1,
        raw,
        id,
        artist: unescapeField(artist),
        album,
        title,
        ambiguous: titles.length > 1 || albums.length > 1,
        multipleAlbums: albums.length > 1,
        valid,
        status: valid ? "未検索" : "形式エラー",
        choices: [],
      };
    })
    .filter((r) => r.raw);
}

export { match, validId } from "./match.js";

export function prepare(rows, existing, allow) {
  const seen = new Set(existing);
  return rows.map((r) => {
    let result = r.excluded ? "除外" : r.pick ? "対象" : r.status;
    if (result === "対象") {
      if (!allow && seen.has(r.pick.uri)) result = "重複除外";
      seen.add(r.pick.uri);
    }
    return { ...r, result };
  });
}

export async function submit(api, plan, progress) {
  const pending = plan.rows.filter((r) => r.result === "対象");
  if (plan.started || !pending.length) return;
  plan.started = true;
  pending.forEach((r) => (r.result = "未送信"));
  let batch = [];
  try {
    if (!plan.id) {
      const p = await api("/me/playlists", plan.details);
      if (!validId(p.id)) throw new Error("作成結果を確認してください");
      plan.id = p.id;
    }
    for (let i = 0; i < pending.length; i += 100) {
      batch = pending.slice(i, i + 100);
      progress(i, pending.length);
      const res = await api("/playlists/" + plan.id + "/items", {
        uris: batch.map((r) => r.pick.uri),
      });
      if (!res.snapshot_id) throw new Error("追加結果を確認してください");
      batch.forEach((r) => (r.result = "成功"));
      batch = [];
    }
  } catch (error) {
    const status = error.rejected ? "失敗" : "結果不明";
    batch.forEach((r) => (r.result = status));
    plan.error = (plan.id ? "追加" : "作成") + status + "：" + error.message;
    plan.unknown = !error.rejected;
  }
}
