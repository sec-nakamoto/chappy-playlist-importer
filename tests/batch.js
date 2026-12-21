// Deterministic fixture. The expected pick is specified by construction, not by the ranker.
export function batch() {
  return Array.from({ length: 30 }, (_, i) => {
    const title = "Song " + i;
    function make(n, type, album, isrc) {
      const id = String(i * 10 + n).padStart(22, "0");
      return {
        id,
        uri: "spotify:track:" + id,
        type: "track",
        name: title,
        artists: [{ name: "Artist" }],
        album: { name: album, album_type: type },
        external_ids: { isrc },
      };
    }
    const code = "JPABC26" + String(i).padStart(5, "0");
    const lp = make(1, "album", "Record", i >= 18 && i < 22 ? undefined : code);
    const single = make(2, "single", title, lp.external_ids.isrc);
    let items, expected;
    if (i < 10) {
      items = [lp];
      expected = lp;
    } else if (i < 22) {
      items = [lp, single];
      expected = single;
    } else if (i < 25) {
      items = [make(3, "album", "Live 2026"), lp];
      expected = lp;
    } else if (i < 28) {
      items = [lp, make(2, "single", title, "JPXYZ2600000")];
    } else {
      items = [{ ...lp, artists: [{ name: "Other" }] }];
    }
    return {
      input: "Artist - " + title,
      page: { items, total: items.length },
      expected: expected?.uri,
    };
  });
}
export async function measure(core, search, mode) {
  const fixture = batch();
  const rows = core.parse(fixture.map((f) => f.input).join("\n"));
  let selected = 0,
    wrong = 0,
    calls = 0;
  for (const [i, row] of rows.entries()) {
    const { page, expected } = fixture[i];
    const result = await search(
      async (path) => {
        calls++;
        const query = new URL(path, "https://example.test").searchParams.get(
          "q",
        );
        if (query !== "artist:Artist track:Song " + i)
          throw Error("unexpected query");
        return { tracks: page };
      },
      row,
      mode,
    );
    if (result.pick) {
      selected++;
      if (result.pick.uri !== expected) wrong++;
    }
  }
  return { selected, manual: fixture.length - selected, wrong, calls };
}
