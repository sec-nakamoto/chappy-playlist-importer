export const validId = (id) =>
  typeof id === "string" && /^[a-zA-Z0-9]{22}$/.test(id);

// Fold width and spacing without discarding punctuation or version labels.
const norm = (s = "") =>
  (s ?? "")
    .normalize("NFC")
    .replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 65248))
    .trim()
    .replace(/\s+/gu, " ")
    .toLowerCase();

const editions = [
  /\blive\b|ライ[ブヴ]/,
  /\b(?:re-?mix|mix)\b|リミックス/,
  /\bcover\b|カバー/,
  /\b(?:inst|instrumental|off vocal)\b|インスト/,
  /\bkaraoke\b|カラオケ/,
  /\bre-?master(?:ed)?\b|リマスター/,
  /\bacoustic\b|アコースティック/,
  /\bdemo\b|デモ版/,
  /\b(?:edit|sped up|slowed|alternate|version)\b|別バージョン/,
];
function edition(s) {
  const text = norm(s);
  return editions.map((re) => re.test(text));
}
const isrc = (t) => {
  const value = t.external_ids?.isrc;
  return typeof value === "string" && /^[a-z]{2}[a-z0-9]{3}\d{7}$/i.test(value)
    ? value.toUpperCase()
    : null;
};
const durationConflictMs = 10_000;
function durationMs(t) {
  const ms = t.duration_ms;
  return Number.isSafeInteger(ms) && ms > 0 ? ms : null;
}

export function durationLabel(t) {
  const ms = durationMs(t);
  if (ms === null) return "";
  const seconds = Math.floor(ms / 1000);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

function release(t) {
  const type = t.album?.album_type;
  if (type === "single") return norm(t.album.name) === norm(t.name) ? 4 : 3;
  return type === "album" ? 2 : type === "compilation" ? 1 : 0;
}
function playable(t) {
  return (
    validId(t?.id) &&
    t.uri === "spotify:track:" + t.id &&
    t.type === "track" &&
    !t.is_local &&
    t.is_playable !== false &&
    !t.restrictions &&
    typeof t.name === "string" &&
    t.name &&
    Array.isArray(t.artists) &&
    t.artists.length &&
    t.artists.every((a) => typeof a?.name === "string") &&
    (t.album?.name == null || typeof t.album.name === "string")
  );
}

export function match(row, page, mode = "strict") {
  const title = norm(row.title),
    artist = norm(row.artist),
    album = norm(row.album);
  const requested = edition(title + " " + album);
  const choices = page.items.filter(
    (t) => playable(t) && (!row.id || t.id === row.id),
  );
  const candidates = choices
    .map((t) => {
      const names =
        norm(t.name) === title &&
        t.artists.some((a) => norm(a.name) === artist);
      const albumOK = !album || norm(t.album?.name) === album;
      const versionOK = edition(t.name + " " + (t.album?.name || "")).every(
        (v, i) => !v || requested[i],
      );
      return {
        t,
        names,
        albumOK,
        versionOK,
        rank: release(t),
        best: t.id === page.bestId,
      };
    })
    .sort(
      (a, b) =>
        Number(b.names) - Number(a.names) ||
        Number(b.albumOK) - Number(a.albumOK) ||
        Number(b.versionOK) - Number(a.versionOK) ||
        b.rank - a.rank ||
        Number(b.best) - Number(a.best),
    );
  const result = {
    choices: candidates.map((c) => c.t),
    pick: null,
    status: choices.length ? "候補あり" : "未検出",
  };
  const manual = (reason) => ({ ...result, reason });
  if (row.id && choices.length) return manual("直接指定の曲を確認してください");
  if (!choices.length)
    return manual(
      album
        ? "指定アルバムに該当なし。指定を外して再検索できます"
        : "該当曲なし",
    );
  if (
    row.ambiguous &&
    (mode === "strict" || !requested.some(Boolean) || row.multipleAlbums)
  )
    return manual("区切り位置を確認してください");
  const exact = candidates.filter((c) => c.names && c.albumOK);
  if (!exact.length)
    return manual(
      album
        ? "曲名・アーティスト・指定アルバムの一致なし"
        : "曲名・アーティストの一致なし",
    );
  if (exact.some((c) => c.t.artists.length !== 1))
    return manual("複数名義を確認してください");
  // Only explicit input may narrow this set before checking for conflicts.
  const artistIds = new Set();
  const durations = [];
  for (const { t } of exact) {
    const id = t.artists[0].id;
    if (typeof id === "string" && id.trim()) artistIds.add(id.trim());
    const ms = durationMs(t);
    if (ms !== null) durations.push(ms);
  }
  if (artistIds.size > 1)
    return manual("同名のアーティストでSpotify IDが異なります");
  if (
    durations.length >= 2 &&
    Math.max(...durations) - Math.min(...durations) >= durationConflictMs
  )
    return manual("候補の再生時間に10秒以上の差があります");
  const usable = exact.filter((c) => c.versionOK);
  if (!usable.length) return manual("指定と異なる版の可能性があります");
  const reasons = ["曲名・アーティスト一致"];
  if (album) reasons.push("指定アルバム一致");
  if (requested.some(Boolean)) reasons.push("指定版一致");
  else if (usable.length < exact.length) reasons.push("通常版を優先");
  const ids = new Set(usable.map((c) => isrc(c.t)));
  const shared = ids.size === 1 && !ids.has(null);
  const incomplete = page.next || page.total !== page.items.length;
  if (mode === "strict" && (exact.length !== 1 || incomplete))
    return manual("一意性を確認できません");
  if ([...ids].filter(Boolean).length > 1)
    return manual("ISRCが異なる音源です");
  if (candidates.some((c) => !c.versionOK && isrc(c.t) && ids.has(isrc(c.t))))
    return manual("ISRCと版情報が矛盾しています");
  const winner = usable[0];
  if (usable.length > 1) {
    const flags = new Set(
      usable.map((c) => c.t.explicit).filter((v) => typeof v === "boolean"),
    );
    if (flags.size > 1) return manual("Explicit表示が異なります");
    if (shared) reasons.push("同一ISRC");
    const tied = usable.filter((c) => c.rank === winner.rank);
    if (tied.length === 1 && (shared || winner.rank === 4)) {
      reasons.push(
        [
          "",
          "コンピレーション",
          "アルバム優先",
          "シングル優先",
          "曲名と同名のシングル優先",
        ][winner.rank],
      );
    } else if (shared) {
      reasons.push(winner.best ? "Spotify最適候補" : "同順位の先頭");
    } else if (
      mode === "free" &&
      winner.best &&
      tied.filter((c) => c.best).length === 1
    ) {
      reasons.push("Spotify最適候補");
    } else return manual("複数候補の音源を特定できません");
  }
  if (incomplete && mode !== "free" && !album && winner.rank !== 4)
    return manual("検索結果に続きがあります");
  return {
    ...result,
    pick: winner.t,
    status: "完全一致",
    reason: reasons.join(" ・ "),
  };
}
