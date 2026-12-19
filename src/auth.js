export const redirect =
  "https://sec-nakamoto.github.io/chappy-playlist-importer/";
const client = "a10fddecf2134f86a33b32f97f791dff";
const scopes = [
  "playlist-read-private",
  "playlist-modify-private",
  "playlist-modify-public",
];
const key = "chappy.pkce";
const encode = (b) =>
  btoa(String.fromCharCode(...new Uint8Array(b)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));
export async function challenge(v) {
  return encode(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)),
  );
}
export async function begin(store, draft) {
  const state = random(),
    verifier = random();
  const code_challenge = await challenge(verifier);
  store.setItem(
    key,
    JSON.stringify({ state, verifier, time: Date.now(), draft }),
  );
  return (
    "https://accounts.spotify.com/authorize?" +
    new URLSearchParams({
      client_id: client,
      redirect_uri: redirect,
      response_type: "code",
      state,
      code_challenge,
      code_challenge_method: "S256",
      scope: scopes.join(" "),
    })
  );
}
export function consume(store, params) {
  const data = store.getItem(key);
  store.removeItem(key);
  const saved = JSON.parse(data);
  if (
    !saved ||
    !Number.isFinite(saved.time) ||
    Date.now() - saved.time > 600000 ||
    !saved.state ||
    !saved.verifier
  )
    return {};
  const code = params.get("code");
  const valid =
    code &&
    !params.has("error") &&
    params.getAll("code").length === 1 &&
    params.getAll("state").length === 1 &&
    saved.state === params.get("state");
  return {
    draft: saved.draft,
    grant: valid
      ? {
          code,
          code_verifier: saved.verifier,
          grant_type: "authorization_code",
          redirect_uri: redirect,
        }
      : null,
  };
}

export function session(request = fetch) {
  let token,
    expires,
    refreshing,
    generation = 0;
  function clear() {
    token = null;
    generation++;
    refreshing = null;
  }
  async function exchange(grant) {
    const version = generation;
    try {
      const response = await request("https://accounts.spotify.com/api/token", {
        method: "POST",
        signal: AbortSignal.timeout(20000),
        redirect: "error",
        body: new URLSearchParams({ ...grant, client_id: client }),
      });
      const t = await response.json();
      const scope = t.scope ?? token?.scope;
      if (
        !response.ok ||
        !t.access_token ||
        !(t.expires_in > 0) ||
        !scopes.every((s) => scope?.split(" ").includes(s)) ||
        version !== generation
      )
        throw Error();
      token = {
        ...t,
        scope,
        refresh_token: t.refresh_token || token?.refresh_token,
      };
      expires = Date.now() + t.expires_in * 1000;
    } catch {
      if (version === generation) clear();
      throw Object.assign(Error("Spotify に再接続してください"), {
        rejected: true,
      });
    }
  }
  async function access(force = false) {
    if (!token || force || Date.now() + 30000 >= expires) {
      if (!token?.refresh_token) {
        clear();
        throw Object.assign(Error("Spotify に接続してください"), {
          rejected: true,
        });
      }
      refreshing ??= exchange({
        grant_type: "refresh_token",
        refresh_token: token.refresh_token,
      }).finally(() => (refreshing = null));
      await refreshing;
    }
    return token.access_token;
  }
  return { exchange, access, clear, connected: () => !!token };
}
