import test from "node:test";
import assert from "node:assert/strict";
import { parse, match, prepare, submit } from "../src/core.js";
import { begin, consume, challenge, session } from "../src/auth.js";
import { search, client, owned, existing } from "../src/spotify.js";

const id = "a".repeat(22);
const track = {
  id,
  uri: "spotify:track:" + id,
  type: "track",
  name: "曲",
  artists: [{ name: "a" }],
};
const row = parse("A - 曲")[0];
const json = (data, status = 200) => Response.json(data, { status });
const auth = { access: async () => "mock" };
test("入力・行番号・複数区切り", () => {
  const list = parse("  A - 曲 \r\n\nBAD\rAC/DC - 🎵 - LIVE");
  assert.deepEqual(
    list.map((r) => [r.line, r.valid]),
    [
      [1, true],
      [3, false],
      [4, true],
    ],
  );
  assert.equal(list[2].title, "🎵 - LIVE");
  assert.ok(list[2].ambiguous);
});
test("直接入力のホストとID検査", () => {
  assert.deepEqual(
    parse(
      track.uri +
        "\nhttps://open.spotify.com/intl-ja/track/" +
        id +
        "?si=example",
    ).map((r) => r.id),
    [id, id],
  );
  assert.ok(!parse("https://evil.example/track/" + id)[0].valid);
  assert.ok(!parse("spotify:track:short")[0].valid);
});
test("一意一致と複数版・続き・利用不可", () => {
  assert.equal(match(row, { items: [track], total: 1 }).pick, track);
  assert.equal(match(row, { items: [track, track], total: 2 }).pick, null);
  assert.equal(
    match(row, { items: [track], total: 2, next: "more" }).pick,
    null,
  );
  assert.equal(
    match(row, { items: [{ ...track, is_playable: false }] }).status,
    "未検出",
  );
});
test("直接取得は手動確定", async () => {
  const result = await search(async (path) => {
    assert.equal(path, "/tracks/" + id);
    return track;
  }, parse(track.uri)[0]);
  assert.equal(result.pick, null);
  assert.equal(result.choices.length, 1);
});
test("検索エンコード", async () => {
  await search(async (path) => {
    const params = new URL(path, "https://example.org").searchParams;
    assert.equal(params.get("type"), "track");
    assert.equal(params.get("q"), "artist:A & B track:#1");
    return { tracks: { items: [] } };
  }, parse("A & B - #1")[0]);
});
test("RFC 7636", async () => {
  assert.equal(
    await challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
    "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
  );
});
for (const variant of ["ok", "wrong", "expired", "duplicate", "denied"]) {
  test("state " + variant, async () => {
    let data;
    const store = {
      setItem: (_, v) => (data = v),
      getItem: () => data ?? null,
      removeItem: () => (data = null),
    };
    const params = new URL(await begin(store, {})).searchParams;
    params.set("code", "fake");
    if (variant === "wrong") params.set("state", "wrong");
    if (variant === "expired")
      data = JSON.stringify({ ...JSON.parse(data), time: 0 });
    if (variant === "duplicate") params.append("state", "foo");
    if (variant === "denied") params.set("error", "denied");
    assert.equal(!!consume(store, params).grant, variant === "ok");
    assert.equal(data, null);
    assert.equal(consume(store, params).grant, undefined);
  });
}
test("更新一本化と切断", async () => {
  let n = 0;
  const s = session(async () =>
    json({
      access_token: String(++n),
      refresh_token: "mock",
      expires_in: n === 1 ? 1 : 3600,
      scope:
        "playlist-read-private playlist-modify-private playlist-modify-public",
    }),
  );
  await s.exchange({});
  assert.deepEqual(await Promise.all([s.access(), s.access()]), ["2", "2"]);
  assert.equal(n, 2);
  s.clear();
  await assert.rejects(s.access());
});
test("不足scope", async () => {
  const s = session(async () =>
    json({ access_token: "mock", expires_in: 3600, scope: "" }),
  );
  await assert.rejects(s.exchange({}));
});
test("429待機後に成功", async () => {
  let n = 0;
  const api = client(
    auth,
    () => {},
    async () =>
      ++n === 1
        ? Response.json({}, { status: 429, headers: { "Retry-After": "7" } })
        : json({ ok: true }),
    async (ms) => assert.equal(ms, 7000),
  );
  assert.ok((await api("/me")).ok);
  assert.equal(n, 2);
});
for (const [status, reason, n] of [
  [429, "QUOTA_EXCEEDED", 1],
  [503, "", 3],
  [403, "", 1],
]) {
  test("読取制限 " + status, async () => {
    let count = 0;
    const api = client(
      auth,
      () => {},
      async () => {
        count++;
        return json({ error: { reason } }, status);
      },
      async () => {},
    );
    await assert.rejects(api("/me"));
    assert.equal(count, n);
  });
}
test("一覧と収録曲のページング・本人限定", async () => {
  const api = client(
    auth,
    () => {},
    async (url) => {
      if (url.endsWith("/me")) return json({ id: "me" });
      const first = url.endsWith("offset=0");
      const item = url.includes("/items")
        ? first
          ? { item: track }
          : { track }
        : { id, public: false, owner: { id: first ? "other" : "me" } };
      return json({
        items: [item],
        next: first ? "https://invalid.example" : null,
        total: 2,
      });
    },
  );
  assert.equal((await owned(api)).length, 1);
  assert.deepEqual(await existing(api, id), [track.uri, track.uri]);
});
test("重複と除外", () => {
  const list = [
    { pick: track },
    { pick: track },
    { pick: track, excluded: true },
  ];
  assert.deepEqual(
    prepare(list, [], false).map((r) => r.result),
    ["対象", "重複除外", "除外"],
  );
  assert.equal(prepare(list, [track.uri], false)[0].result, "重複除外");
  assert.equal(prepare(list, [track.uri], true)[1].result, "対象");
});
const makePlan = () => ({
  details: { name: "test", public: false },
  rows: Array.from({ length: 201 }, (_, i) => ({
    result: "対象",
    pick: { uri: String(i) },
  })),
});
test("新規作成・順序・100件分割・二重送信", async () => {
  const requests = [],
    plan = makePlan();
  const api = client(
    auth,
    () => {},
    async (url, opts) => {
      requests.push([url, JSON.parse(opts.body)]);
      return json({ id, snapshot_id: "s" }, 201);
    },
  );
  await Promise.all([submit(api, plan, () => {}), submit(api, plan, () => {})]);
  assert.ok(requests[0][0].endsWith("/me/playlists"));
  assert.equal(requests[0][1].public, false);
  assert.deepEqual(
    requests.slice(1).map((r) => r[1].uris.length),
    [100, 100, 1],
  );
  assert.deepEqual(
    requests.slice(1).flatMap((r) => r[1].uris),
    plan.rows.map((r) => r.pick.uri),
  );
});
for (const status of [403, 429, 503, 0]) {
  test("追加の途中停止 " + status, async () => {
    let n = 0;
    const plan = { ...makePlan(), id };
    const api = client(
      auth,
      () => {},
      async (url) => {
        assert.ok(url.endsWith("/" + id + "/items"));
        if (++n === 1) return json({ snapshot_id: "s" });
        if (!status) throw Error();
        return json({}, status);
      },
    );
    await submit(api, plan, () => {});
    assert.equal(n, 2);
    assert.deepEqual(
      [0, 100, 200].map((i) => plan.rows[i].result),
      [
        "成功",
        status === 403 || status === 429 ? "失敗" : "結果不明",
        "未送信",
      ],
    );
  });
}
test("作成応答消失は再送しない", async () => {
  const plan = makePlan();
  let calls = 0;
  const api = client(
    auth,
    () => {},
    async () => {
      calls++;
      throw Error();
    },
  );
  await submit(api, plan, () => {});
  await submit(api, plan, () => {});
  assert.equal(calls, 1);
  assert.ok(plan.unknown);
  assert.ok(plan.rows.every((r) => r.result === "未送信"));
});
test("401の読取は1回だけ更新", async () => {
  let refresh = 0,
    calls = 0;
  const api = client(
    {
      access: async (force) => {
        if (force) refresh++;
        return "fake";
      },
      clear() {},
    },
    () => {},
    async () => {
      calls++;
      return json({}, 401);
    },
  );
  await assert.rejects(api("/me"));
  assert.equal(refresh, 1);
  assert.equal(calls, 2);
});
test("収録曲の欠損は停止", async () => {
  await assert.rejects(
    existing(async () => ({ items: [{ item: null }], total: 1 }), id),
  );
});

for (const [label, corrupt] of Object.entries({
  "破損JSON": () => "{",
  "配列": () => "[]",
  "null": () => "null",
  "未来日時": s => JSON.stringify({...s, time: Date.now() + 60000}),
  "日時の型": s => JSON.stringify({...s, time: {toString: 0}}),
  "stateの型": s => JSON.stringify({...s, state: [s.state]}),
  "verifierの型": s => JSON.stringify({...s, verifier: true}),
  "短いverifier": s => JSON.stringify({...s, verifier: "a"}),
  "下書きの型": s => JSON.stringify({...s, draft: {raw: []}}),
})) {
  test("破損データを消費後に再接続できる " + label, async () => {
    let data;
    const store = {
      setItem: (_, v) => (data = v),
      getItem: () => data,
      removeItem: () => (data = null),
    };
    async function start() {
      const params = new URL(await begin(store, {raw: "A - B"})).searchParams;
      params.set("code", "fake");
      return params;
    }
    const params = await start();
    data = corrupt(JSON.parse(data));
    assert.deepEqual(consume(store, params), {invalid: true});
    assert.equal(data, null);
    assert.ok(consume(store, await start()).grant);
  });
}
