export const validId = (id) =>
  typeof id === "string" && /^[a-zA-Z0-9]{22}$/.test(id);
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
      const [artist, ...titles] = raw.split(/\s+-\s+/);
      const title = titles.join(" - ");
      const valid =
        validId(id) || (!!title && !/^(spotify:|https?:)/i.test(raw));
      return {
        line: i + 1,
        raw,
        id,
        artist,
        title,
        ambiguous: titles.length > 1,
        valid,
        status: valid ? "未検索" : "形式エラー",
        choices: [],
      };
    })
    .filter((r) => r.raw);
}

const norm = (s) =>
  s.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
export function match(row, page) {
  const score = (t) =>
    2 * Number(norm(t.name) === norm(row.title)) +
    Number(t.artists.some((a) => norm(a.name) === norm(row.artist)));
  const choices = page.items
    .filter(
      (t) =>
        t &&
        validId(t.id) &&
        t.uri === "spotify:track:" + t.id &&
        t.type === "track" &&
        !t.is_local &&
        t.is_playable !== false &&
        !t.restrictions &&
        t.name &&
        t.artists?.length &&
        (!row.id || row.id === t.id),
    )
    .sort((a, b) => score(b) - score(a));
  const top = choices[0];
  const exact =
    !row.id &&
    top &&
    !row.ambiguous &&
    !page.next &&
    page.total === page.items.length &&
    top.artists.length === 1 &&
    score(top) === 3 &&
    (!choices[1] || score(choices[1]) < 3);
  return {
    choices,
    pick: exact ? top : null,
    status: exact ? "完全一致" : top ? "候補あり" : "未検出",
  };
}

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
