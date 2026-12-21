import { durationLabel } from "../src/match.js";
import test from "node:test";
import assert from "node:assert/strict";
import { parse, match, prepare } from "../src/core.js";
import { client, owned, search, profile } from "../src/spotify.js";

const recording = "JPABC2600001";
function song(n, type = "album", album = "Record", isrc) {
  const id = String(n).padStart(22, "0");
  return {
    id,
    type: "track",
    uri: "spotify:track:" + id,
    artists: [{ name: "Artist" }],
    name: "Song",
    album: { name: album, album_type: type },
    external_ids: { isrc },
  };
}
const original = song(1, "album", "Record", recording);
const single = song(2, "single", "Song", recording);
const live = song(3, "album", "Live 2026");
const assess = (
  items,
  mode = "recommended",
  query = "Artist - Song",
  extra = {},
) => match(parse(query)[0], { items, total: items.length, ...extra }, mode);

test("FR-10 アルバム・区切り・既存形式", () => {
  const [a, b, c] = parse("Ａ - A \\| B | LP\nA - A|B\nA - 曲 - LIVE");
  assert.deepEqual(
    [a.title, a.album, b.title, b.album, c.title],
    ["A | B", "LP", "A|B", "", "曲 - LIVE"],
  );
  assert.equal(
    assess([original], "strict", "Ａｒｔｉｓｔ - ＳＯＮＧ").pick,
    original,
  );
});
test("FR-07/08 厳密とおすすめ・欠損", () => {
  const tracks = [song(1), song(2, "single", "Song")];
  assert.equal(assess(tracks, "strict").pick, null);
  assert.equal(assess(tracks).pick, tracks[1]);
  assert.equal(assess([tracks[0]]).pick, tracks[0]);
  assert.equal(
    assess(tracks, "recommended", "Artist - Song | Record").pick,
    tracks[0],
  );
  assert.equal(assess(tracks, "free", "Artist - Song | Other").pick, null);
});
for (const label of [
  "Live",
  "Remix",
  "Cover",
  "Instrumental",
  "Karaoke",
  "Remastered",
  "ライブ",
  "リマスター",
]) {
  test("FR-07 通常版と " + label, () => {
    const alt = song(3, "single", label);
    assert.equal(assess([alt, original]).pick, original);
    assert.equal(assess([alt], "free").pick, null);
    assert.equal(
      assess([alt, original], "recommended", "Artist - Song | " + label).pick,
      alt,
    );
    const titled = { ...alt, name: "Song - " + label };
    assert.equal(
      assess([original, titled], "recommended", "Artist - " + titled.name).pick,
      titled,
    );
  });
}
test("FR-11 ISRCは順位の補助。重複除外はURI単位", () => {
  const comp = song(4, "compilation", "Collection", recording);
  assert.equal(assess([comp, original]).pick, original);
  assert.equal(assess([original, comp, single]).pick, single);
  assert.match(assess([original, comp, single]).reason, /ISRC/);
  assert.deepEqual(
    prepare([{ pick: single }, { pick: original }], [], false).map(
      (r) => r.result,
    ),
    ["対象", "対象"],
  );
});
test("FR-11 異なるISRC・矛盾した版情報は最適候補でも保留", () => {
  for (const alt of [
    song(5, "album", "LP", "JPABC2600002"),
    song(5, "album", "Live", recording),
  ]) {
    assert.equal(
      assess([alt, single], "free", undefined, { bestId: single.id }).pick,
      null,
    );
  }
});
test("FR-08 おまかせでも不一致や複数名義は自動選択しない", () => {
  for (const other of [
    { ...single, name: "Other" },
    { ...single, artists: [{ name: "Other" }] },
    { ...single, artists: [{ name: "Artist" }, { name: "Other" }] },
  ]) {
    assert.equal(
      assess([other], "free", undefined, { bestId: other.id }).pick,
      null,
    );
  }
});
test("FR-08 best_matchあり・なし、候補外ID", async () => {
  const items = [song(1), song(2)];
  for (const best of [undefined, single, { id: "x".repeat(22) }]) {
    const api = async (path) => {
      const params = new URL(path, "https://example.test").searchParams;
      assert.equal(params.get("q"), "artist:Artist track:Song album:Record");
      assert.equal(params.get("best_match"), "true");
      return { tracks: { items, total: 2 }, best_match: best };
    };
    const row = parse("Artist - Song | Record")[0];
    assert.equal((await search(api, row, "recommended")).pick, null);
    assert.equal(
      (await search(api, row, "free")).pick,
      best === single ? items[1] : null,
    );
  }
});
test("FR-08 best_match拒否は通常検索へ一度だけ切替", async () => {
  const calls = [];
  const api = client(
    { access: async () => "fake" },
    () => {},
    async (url) => {
      calls.push(url);
      return url.includes("best_match")
        ? Response.json({}, { status: 400 })
        : Response.json({ tracks: { items: [original], total: 1 } });
    },
  );
  assert.equal(
    (await search(api, parse("Artist - Song")[0])).pick.id,
    original.id,
  );
  assert.equal(calls.length, 2);
});
test("FR-12/13 本人所有のみ、名前欠落時はID", async () => {
  const lists = ["A", "B"].map((id, n) => ({
    owner: { id },
    public: false,
    id: song(n).id,
  }));
  for (const id of ["A", "B"]) {
    const api = async (path) =>
      path === "/me"
        ? { id, display_name: id === "A" ? "Alice" : null, email: "unused" }
        : { items: lists, total: 2 };
    const user = await profile(api);
    assert.deepEqual(user, { id, name: id === "A" ? "Alice" : "B" });
    assert.deepEqual(
      await owned(api, user),
      lists.filter((p) => p.owner.id === id),
    );
  }
});
for (const [body, expected] of [
  ["User not registered in the Developer Dashboard", /管理者/],
  [{ error: { reason: "USER_NOT_WHITELISTED" } }, /管理者/],
  [{ error: { message: "Insufficient client scope" } }, /権限/],
  [{ error: { reason: "QUOTA_EXCEEDED" } }, /クォータ/],
]) {
  test("FR-14 403 " + JSON.stringify(body), async () => {
    const api = client(
      { access: async () => "fake" },
      () => {},
      async () =>
        new Response(typeof body === "string" ? body : JSON.stringify(body), {
          status: 403,
        }),
    );
    await assert.rejects(profile(api), expected);
  });
}

import * as core from "../src/core.js";
import { measure } from "./batch.js";
test("FR-07 30曲モック一括照合", async () => {
  for (const [mode, selected] of [
    ["strict", 10],
    ["recommended", 25],
    ["free", 25],
  ]) {
    assert.deepEqual(await measure(core, search, mode), {
      selected,
      manual: 30 - selected,
      wrong: 0,
      calls: 30,
    });
  }
});

test("区切りのエスケープとアルバム内ハイフン", () => {
  const row = parse("A \\- B - Song \\| Mix | Album - 2026")[0];
  assert.deepEqual(
    [row.artist, row.title, row.album, row.ambiguous],
    ["A - B", "Song | Mix", "Album - 2026", false],
  );
});
test("同じISRCでもExplicitの矛盾は手動", () => {
  assert.equal(
    assess(
      [
        { ...single, explicit: true },
        { ...original, explicit: false },
      ],
      "free",
    ).pick,
    null,
  );
});

test("FR-11 同じISRCでも曲名の版表記が矛盾したら保留", () => {
  assert.equal(
    assess([single, { ...original, name: "Song (Remix)" }]).pick,
    null,
  );
});

function metadata(track, artistId, duration_ms) {
  return { ...track, artists: [{ name: "Artist", id: artistId }], duration_ms };
}
const artistA = "a".repeat(22);
const artistB = "b".repeat(22);
const albumCut = metadata(original, artistA, 180000);

test("FR-07 同名の別IDは全モードで保留。欠損候補が混ざっても検出", () => {
  const other = metadata(single, artistB, 180000);
  for (const mode of ["strict", "recommended", "free"]) {
    const result = assess([albumCut, song(7), other], mode, undefined, {
      bestId: other.id,
    });
    assert.equal(result.pick, null);
    assert.match(result.reason, /Spotify ID/);
  }
});

test("FR-07 指定アルバムで別ID・異なる長さの候補を絞れる", () => {
  const other = metadata(single, artistB, 240000);
  assert.equal(
    assess([albumCut, other], "recommended", "Artist - Song | Record").pick,
    albumCut,
  );
  assert.equal(
    assess(
      [albumCut, { ...other, album: original.album }],
      "free",
      "Artist - Song | Record",
    ).pick,
    null,
  );
});

for (const shared of [true, false]) {
  test("FR-07 再生時間差を優先 " + (shared ? "同一ISRC" : "ISRC欠損"), () => {
    const lp = shared ? original : song(1);
    const hit = shared ? single : song(2, "single", "Song");
    const items = [
      metadata(hit, artistA, 210000),
      metadata(lp, artistA, 180000),
    ];
    for (const mode of ["strict", "recommended", "free"]) {
      const result = assess(items, mode, undefined, { bestId: hit.id });
      assert.equal(result.pick, null);
      assert.match(result.reason, /再生時間/);
    }
  });
}

test("FR-07 同一IDで長さが近いシングルを優先、10秒差から保留", () => {
  for (const ms of [180000, 180500, 189999]) {
    const cut = metadata(single, artistA, ms);
    assert.equal(assess([albumCut, cut]).pick, cut);
  }
  assert.equal(
    assess([albumCut, metadata(single, artistA, 190000)]).pick,
    null,
  );
});

test("FR-07 欠損値は矛盾にも一致の証拠にも使わない", () => {
  assert.equal(assess([original, single]).pick, single);
  assert.equal(assess([albumCut, single]).pick, single);
  assert.equal(assess([song(1), song(2)]).pick, null);
  const long = metadata(single, undefined, 220000);
  assert.equal(assess([long, song(4), albumCut]).pick, null);
});

test("候補の再生時間は分:秒。欠損と不正値は非表示", () => {
  for (const ms of [undefined, null, 0, -1, NaN, Infinity, "10000"]) {
    assert.equal(durationLabel({ duration_ms: ms }), "");
  }
  assert.equal(durationLabel({ duration_ms: 59999 }), "0:59");
  assert.equal(durationLabel({ duration_ms: 3601000 }), "60:01");
});
