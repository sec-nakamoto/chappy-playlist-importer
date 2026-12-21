import { durationLabel } from "./match.js";
import { parse, prepare, submit, match } from "./core.js";
import { session, redirect, begin, consume } from "./auth.js";
import { client, search, owned, existing, profile } from "./spotify.js";

const $ = (id) => document.getElementById(id);
const auth = session();
const notice = (text) => ($("notice").textContent = text);
const api = client(auth, notice);
const marker = "chappy.pending";
let account,
  draftOwner = "",
  approved = false;
let stopped = false;
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});

$("stop").onclick = () => {
  stopped = true;
  notice("現在の曲で停止します");
};
let rows = [],
  plan,
  busy = false,
  done = false;
const supported =
  location.origin + location.pathname === redirect && self === top;

function element(tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}
function link(type, id, title) {
  const a = element("a", title + " ↗");
  a.href = "https://open.spotify.com/" + type + "/" + id;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}
function screen(step) {
  const id = ["input", "review", "summary", "summary"][step];
  if (step === 1) $("settings").append($("strategy"));
  if (step === 0) $("raw").before($("strategy"));
  for (const section of $("work").children) section.hidden = section.id !== id;
  document
    .querySelectorAll("nav li")
    .forEach((li, i) =>
      i === step
        ? li.setAttribute("aria-current", "step")
        : li.removeAttribute("aria-current"),
    );
  const title = $(id).querySelector("h2");
  title.tabIndex = -1;
  title.focus();
}
async function run(fn) {
  if (busy) return;
  busy = true;
  $("work").disabled = $("login").disabled = true;
  notice("");
  try {
    await fn();
  } catch (e) {
    notice(
      e instanceof TypeError ? "通信または応答を確認してください" : e.message,
    );
    $("notice").scrollIntoView({ block: "center" });
  } finally {
    busy = false;
    $("stop").hidden = true;
    $("work").disabled = $("login").disabled = false;
    if (!auth.connected()) {
      account = null;
      $("account").textContent = "";
      $("recipient").textContent = "";
    }
    $("login").textContent = auth.connected()
      ? "接続中 ・ ログアウト"
      : "Spotify に接続";
  }
}
function count() {
  const lines = parse($("raw").value);
  const invalid = lines.filter((r) => !r.valid).length;
  $("count").textContent =
    lines.length + " 行" + (invalid ? " ・ 形式エラー " + invalid : "");
  $("find").disabled = lines.length === invalid;
}
$("raw").oninput = count;
$("sample").onclick = () => {
  if (!$("raw").value || confirm("入力をサンプルに置き換えますか？")) {
    $("raw").value = $("raw").placeholder;
    count();
  }
};
async function login() {
  if (!supported)
    throw Error("実認証は登録済みの GitHub Pages URL でのみ利用できます");
  const draft = {
    raw: $("raw").value,
    owner: draftOwner,
    strategy: $("auto").value,
    name: $("name").value,
    description: $("description").value,
  };
  try {
    location.assign(await begin(sessionStorage, draft));
  } catch {
    sessionStorage.removeItem("chappy.pkce");
    throw Error("認証を開始できません");
  }
}
$("login").onclick = () =>
  run(async () => {
    if (!auth.connected()) return login();
    auth.clear();
    sessionStorage.removeItem("chappy.pkce");
    location.replace(redirect);
  });
const trackName = (t) =>
  t.artists.map((a) => a.name).join(", ") +
  " — " +
  t.name +
  " ・ " +
  (t.album?.name || "アルバム不明");

const hint = {
  strict: "一意の完全一致のみ選択します。",
  recommended: "通常版や指定アルバム、同じ音源のシングルを優先します。",
  free: "曲名とアーティストの一致を条件に、Spotifyの最適候補も使います。",
};
function state(row) {
  if (row.excluded) return "除外済み";
  if (row.pick) return row.manual ? "手動選択済み" : "自動選択済み";
  if (row.status === "未検出") return "該当曲なし";
  return "手動確認が必要";
}
function updateStats(reset = true) {
  if (reset) {
    if (approved) notice("照合内容を変更したため、一括承認を解除しました。");
    approved = false;
  }
  const counts = new Map(
    [
      "自動選択済み",
      "手動確認が必要",
      "手動選択済み",
      "該当曲なし",
      "除外済み",
    ].map((s) => [s, 0]),
  );
  for (const row of rows) counts.set(state(row), counts.get(state(row)) + 1);
  $("stats").textContent = Array.from(counts, ([k, n]) => k + " " + n).join(
    " ・ ",
  );
  const auto = counts.get("自動選択済み");
  $("approve").hidden = !auto;
  $("approvalNote").hidden = !auto || approved;
  $("approve").disabled = approved;
  $("approve").textContent = approved
    ? "一括承認済み"
    : auto + "曲の自動選択を一括承認";
  $("check").disabled = !!auto && !approved;
}
$("approve").onclick = () => {
  approved = true;
  updateStats(false);
  notice("自動選択を承認しました。登録先を確認してください。");
};
$("hint").textContent = hint[$("auto").value];
$("auto").onchange = () => {
  $("hint").textContent = hint[$("auto").value];
  notice("");
  for (const row of rows) {
    if (!row.manual && row.page)
      Object.assign(row, match(row.criteria, row.page, $("auto").value));
    render(row);
  }
  updateStats();
};
function render(row) {
  const box = row.box;
  const status = element("span", state(row));
  const why = element("p", row.excluded ? "" : row.reason || row.status);
  const query = element("input", "");
  query.value = row.query ?? row.raw;
  query.oninput = () => {
    row.query = query.value;
    row.pick = null;
    row.choices = [];
    row.manual = false;
    row.page = null;
    row.reason = "";
    row.status = why.textContent = "再検索してください";
    status.textContent = state(row);
    updateStats();
    box.querySelectorAll("label").forEach((label) => label.remove());
  };
  query.setAttribute("aria-label", row.line + "行目の検索条件");
  const retry = element("button", "再検索");
  retry.onclick = () => run(() => lookup(row, query.value));
  const exclude = element("button", row.excluded ? "除外を解除" : "除外");
  exclude.onclick = () => {
    row.excluded = !row.excluded;
    updateStats();
    render(row);
  };
  box.replaceChildren(
    element("strong", row.line + ". " + row.raw + "　"),
    status,
    why,
    query,
    retry,
  );
  if (!row.excluded)
    for (const t of row.choices) {
      const label = element("label", "");
      const radio = element("input", "");
      radio.type = "radio";
      radio.name = "track" + row.line;
      radio.checked = t === row.pick;
      radio.onchange = () => {
        row.pick = t;
        row.manual = true;
        row.status = status.textContent = state(row);
        row.reason = why.textContent = "手動で指定した候補";
        updateStats();
      };
      const duration = durationLabel(t);
      label.append(
        radio,
        " " + trackName(t) + (duration ? " ・ " + duration : "") + " ",
        link("track", t.id, "Spotify"),
      );
      box.append(label);
    }
  if (row.excluded) box.append("除外中　");
  box.append(exclude);
}
async function lookup(row, value, cache) {
  const parts = parse(value);
  const q = parts[0];
  Object.assign(row, {
    query: value,
    manual: false,
    reason: "",
    criteria: q,
    page: null,
    choices: [],
    pick: null,
    excluded: false,
    status: "形式エラー",
  });
  if (parts.length === 1 && q.valid) {
    try {
      const result =
        cache?.get(value) ?? (await search(api, q, $("auto").value));
      cache?.set(value, result);
      Object.assign(row, result);
    } catch (e) {
      row.status =
        "検索失敗：" +
        (e instanceof TypeError ? "応答エラー" : e.message) +
        (q.id ? "（Artist - Title で再検索できます）" : "");
      if (e.stop || !auth.connected()) throw e;
    } finally {
      render(row);
      updateStats();
    }
  } else {
    render(row);
    updateStats();
  }
}
$("find").onclick = () =>
  run(async () => {
    if (!auth.connected()) return login();
    rows = parse($("raw").value);
    $("rows").replaceChildren();
    for (const r of rows) {
      r.box = element("article", "");
      $("rows").append(r.box);
      render(r);
    }
    updateStats();
    screen(1);
    stopped = false;
    $("stop").hidden = false;
    const cache = new Map();
    for (const [i, r] of rows.entries()) {
      if (stopped) {
        notice("照合を中止しました");
        return;
      }
      notice("照合中 " + (i + 1) + " / " + rows.length);
      if (r.valid) await lookup(r, r.raw, cache);
    }
    notice("照合が終了しました。候補を確認してください。");
  });
$("edit").onclick = () => {
  notice("");
  screen(0);
};
$("mode").onchange = () =>
  run(async () => {
    const append = $("mode").value === "existing";
    $("create").hidden = append;
    $("lists").hidden = !append;
    $("lists").replaceChildren(new Option("プレイリストを選択", ""));
    if (append) {
      const lists = await owned(api, account);
      for (const p of lists)
        $("lists").add(
          new Option(p.name + " ・ " + (p.public ? "公開" : "非公開"), p.id),
        );
      if (!lists.length)
        notice("本人所有のリストがありません。新規作成を利用してください。");
    }
  });
async function target(id) {
  const list = (await owned(api, account)).find((p) => p.id === id);
  if (!list) throw Error("本人所有の登録先を選択してください");
  return list;
}
function report() {
  const d = plan.details;
  $("heading").textContent = done ? "登録結果" : "登録内容を確認";
  $("recipient").textContent = "登録先アカウント：" + plan.account.name;
  $("destination").replaceChildren(
    (plan.append ? "追加" : "新規") +
      " ・ " +
      (d.public ? "公開" : "非公開") +
      " ・ ",
    plan.id ? link("playlist", plan.id, d.name) : d.name,
    "　" + (plan.allow ? "重複を許可" : "重複を除外"),
    element("br", ""),
    d.description || "",
  );
  $("recovery").hidden = !plan.error;
  if (plan.error) {
    const next = plan.id
      ? "入力に戻り、未登録の曲だけを残して、上記の既存プレイリストに追加してください。"
      : plan.unknown
        ? "Spotify で作成済みか確認してください。作成済みならそのリストに追加し、確認できない間は再作成しないでください。"
        : "作成に失敗しました。原因を解消してから入力に戻ってください。";
    $("action").textContent = plan.error + "。" + next;
  }
  const tally = {};
  const items = plan.rows.map((r) => {
    tally[r.result] = (tally[r.result] || 0) + 1;
    const item = element("article", r.line + ". " + r.raw + "　");
    item.append(element("span", r.result));
    if (r.pick)
      item.append(
        element("br", ""),
        link("track", r.pick.id, trackName(r.pick)),
      );
    return item;
  });
  $("results").replaceChildren(
    element(
      "strong",
      Object.entries(tally)
        .map(([k, v]) => k + " " + v)
        .join(" ・ "),
    ),
    ...items,
  );
  $("ack").checked = false;
  $("consent").hidden = $("send").hidden = done;
  $("send").disabled = true;
  $("back").textContent = done ? "入力に戻る" : "照合に戻る";
  screen(done ? 3 : 2);
}
$("check").onclick = () =>
  run(async () => {
    if (!account) throw Error("再接続してください");
    if (!approved && rows.some((r) => state(r) === "自動選択済み"))
      throw Error("自動選択を承認してください");
    const append = $("mode").value === "existing",
      allow = $("allow").checked;
    const id = append ? $("lists").value : null;
    const details = append
      ? await target(id)
      : {
          name: $("name").value.trim(),
          description: $("description").value,
          public: $("publish").checked,
        };
    if (!details.name) throw Error("プレイリスト名を入力してください");
    const before = id && !allow ? await existing(api, id) : [];
    plan = {
      account,
      append,
      allow,
      id,
      details,
      before,
      rows: prepare(rows, before, allow),
    };
    done = false;
    report();
  });
$("ack").onchange = () =>
  ($("send").disabled =
    !$("ack").checked || !plan.rows.some((r) => r.result === "対象"));
$("back").onclick = () => {
  notice("");
  screen(done ? 0 : 1);
};
$("copy").onclick = () =>
  run(async () => {
    if (!navigator.clipboard) throw Error("コピーには HTTPS 接続が必要です");
    await navigator.clipboard.writeText(
      plan.rows
        .map((r) =>
          [r.result, r.raw, r.pick ? trackName(r.pick) : ""]
            .map((field) =>
              field.replace(/[\r\n\t]/g, " ").replace(/^(?=\s*[=+@-])/, "'"),
            )
            .join("\t"),
        )
        .join("\n"),
    );
    notice("一覧をコピーしました");
  });
$("send").onclick = () =>
  run(async () => {
    if (plan.started || !$("ack").checked || !supported) return;
    if (
      sessionStorage.getItem(marker) &&
      !confirm("前回の結果が不明です。Spotify で登録状況を確認しましたか？")
    )
      return;
    if (!account || (await profile(api)).id !== plan.account.id) {
      auth.clear();
      $("send").disabled = true;
      throw Error("アカウントを確認できません。再接続してください");
    }
    if (plan.id) {
      const current = await target(plan.id);
      if (
        current.snapshot_id !== plan.details.snapshot_id ||
        current.public !== plan.details.public ||
        current.name !== plan.details.name ||
        (!plan.allow &&
          JSON.stringify(plan.before) !==
            JSON.stringify(await existing(api, plan.id)))
      )
        throw Error("登録先が変更されました。照合に戻って再確認してください");
    }
    sessionStorage.setItem(marker, "1");
    notice("登録中…");
    await submit(api, plan, (i, n) => notice("登録中 " + i + " / " + n));
    done = true;
    if (!plan.unknown) sessionStorage.removeItem(marker);
    report();
    notice(
      plan.error
        ? plan.error + "。再送前に Spotify で登録状態を確認してください。"
        : "登録が完了しました",
    );
  });
run(async () => {
  const params = new URLSearchParams(location.search);
  if (location.search || location.hash)
    history.replaceState(null, "", location.pathname);
  count();
  if (sessionStorage.getItem(marker))
    notice("前回の登録結果を Spotify で確認してください");
  if (!supported) return;
  const { draft, grant, invalid } = consume(sessionStorage, params);
  function restoreDraft() {
    for (const key of ["raw", "name", "description"])
      $(key).value = draft[key] || "";
    if (Object.hasOwn(hint, draft.strategy)) {
      $("auto").value = draft.strategy;
      $("hint").textContent = hint[draft.strategy];
    }
    count();
  }
  if (draft && !draft.owner) restoreDraft();
  if (grant) {
    await auth.exchange(grant);
    try {
      account = await profile(api);
      draftOwner = account.id;
      if (draft?.owner === account.id) restoreDraft();
      $("account").textContent = account.name;
    } catch (e) {
      auth.clear();
      throw e;
    }
    if (!sessionStorage.getItem(marker))
      notice("接続しました。曲を照合してください。");
  } else if (invalid || draft || params.size)
    throw Error("認証が中断されたか期限切れです。再接続してください");
});
