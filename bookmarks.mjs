import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { exec } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const CLIENT_ID = process.env.X_CLIENT_ID;
const CLIENT_SECRET = process.env.X_CLIENT_SECRET;
const REDIRECT_URI = "http://localhost:3000/callback";
const SCOPES = ["bookmark.read", "tweet.read", "users.read", "offline.access"].join(" ");
const TOKEN_FILE = ".tokens.json";

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error("Missing X_CLIENT_ID or X_CLIENT_SECRET");
  process.exit(1);
}

const base64url = (buf) =>
  buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const basicAuth = `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64")}`;

const saveTokens = (t) => {
  writeFileSync(TOKEN_FILE, JSON.stringify({
    access_token: t.access_token,
    refresh_token: t.refresh_token,
    expires_at: Date.now() + t.expires_in * 1000,
  }, null, 2));
};

const loadTokens = () => existsSync(TOKEN_FILE) ? JSON.parse(readFileSync(TOKEN_FILE, "utf8")) : null;

const refreshTokens = async (refresh_token) => {
  const r = await fetch("https://api.x.com/2/oauth2/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", authorization: basicAuth },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token }),
  });
  const t = await r.json();
  if (!r.ok) throw new Error(`Refresh failed: ${JSON.stringify(t)}`);
  saveTokens(t);
  return t;
};

const authViaBrowser = () => new Promise((resolve) => {
  const codeVerifier = base64url(randomBytes(32));
  const codeChallenge = base64url(createHash("sha256").update(codeVerifier).digest());
  const state = base64url(randomBytes(16));

  const authUrl = new URL("https://x.com/i/oauth2/authorize");
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", CLIENT_ID);
  authUrl.searchParams.set("redirect_uri", REDIRECT_URI);
  authUrl.searchParams.set("scope", SCOPES);
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost:3000");
    if (url.pathname !== "/callback") return res.writeHead(404).end();
    if (url.searchParams.get("state") !== state || !url.searchParams.get("code")) {
      return res.writeHead(400).end("state mismatch or missing code");
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<h1>Authorized - you can close this tab.</h1>");

    const r = await fetch("https://api.x.com/2/oauth2/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", authorization: basicAuth },
      body: new URLSearchParams({
        code: url.searchParams.get("code"),
        grant_type: "authorization_code",
        redirect_uri: REDIRECT_URI,
        code_verifier: codeVerifier,
      }),
    });
    const t = await r.json();
    if (!r.ok) { console.error("Token exchange failed:", t); process.exit(1); }
    saveTokens(t);
    server.close();
    resolve(t);
  });

  server.listen(3000, () => {
    console.log("Open to authorize:\n", authUrl.toString());
    exec(`open "${authUrl.toString()}"`);
  });
});

const getAccessToken = async () => {
  const stored = loadTokens();
  if (stored?.refresh_token) {
    try {
      const fresh = await refreshTokens(stored.refresh_token);
      console.log("Refreshed token via refresh_token");
      return fresh.access_token;
    } catch (e) {
      console.log("Refresh failed, falling back to browser auth:", e.message);
    }
  }
  const t = await authViaBrowser();
  return t.access_token;
};

const access_token = await getAccessToken();
const hdr = { authorization: `Bearer ${access_token}` };
const me = await (await fetch("https://api.x.com/2/users/me", { headers: hdr })).json();

const TWEET_FIELDS = "created_at,author_id,text,public_metrics,entities,attachments,referenced_tweets,lang,article,note_tweet";
const EXPANSIONS = "author_id,attachments.media_keys,referenced_tweets.id,referenced_tweets.id.author_id";
const USER_FIELDS = "name,username,verified";
const MEDIA_FIELDS = "type,url,preview_image_url,alt_text";

const bookmarksParams = new URLSearchParams({
  max_results: "10",
  "tweet.fields": TWEET_FIELDS,
  expansions: EXPANSIONS,
  "user.fields": USER_FIELDS,
  "media.fields": MEDIA_FIELDS,
});
const body = await (await fetch(`https://api.x.com/2/users/${me.data.id}/bookmarks?${bookmarksParams}`, { headers: hdr })).json();

const users = new Map();
const media = new Map();
const tweets = new Map();
const merge = (res) => {
  for (const u of res.includes?.users ?? []) users.set(u.id, u);
  for (const m of res.includes?.media ?? []) media.set(m.media_key, m);
  for (const t of res.includes?.tweets ?? []) tweets.set(t.id, t);
  for (const t of res.data ?? []) tweets.set(t.id, t);
};
merge(body);

const missingIds = () => {
  const ids = new Set();
  for (const t of tweets.values()) {
    for (const ref of t.referenced_tweets ?? []) {
      if (!tweets.has(ref.id)) ids.add(ref.id);
    }
  }
  return [...ids];
};

let depth = 0;
while (true) {
  const ids = missingIds();
  if (!ids.length) break;
  if (++depth > 10) { console.warn("Max chain depth reached"); break; }
  console.log(`Resolving ${ids.length} referenced tweet(s) at depth ${depth}`);
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const p = new URLSearchParams({
      ids: chunk.join(","),
      "tweet.fields": TWEET_FIELDS,
      expansions: EXPANSIONS,
      "user.fields": USER_FIELDS,
      "media.fields": MEDIA_FIELDS,
    });
    const res = await (await fetch(`https://api.x.com/2/tweets?${p}`, { headers: hdr })).json();
    merge(res);
  }
}

const shapeTweet = (t, seen = new Set()) => {
  if (seen.has(t.id)) return { id: t.id, circular: true };
  const nextSeen = new Set(seen).add(t.id);
  const author = users.get(t.author_id);
  return {
    id: t.id,
    created_at: t.created_at,
    text: t.text,
    lang: t.lang,
    url: author ? `https://x.com/${author.username}/status/${t.id}` : undefined,
    author: author && { id: author.id, username: author.username, name: author.name },
    metrics: t.public_metrics,
    media: (t.attachments?.media_keys ?? []).map((k) => media.get(k)).filter(Boolean),
    entities: t.entities,
    article: t.article,
    note_tweet: t.note_tweet,
    referenced_tweets: (t.referenced_tweets ?? []).map((ref) => {
      const full = tweets.get(ref.id);
      return full ? { type: ref.type, ...shapeTweet(full, nextSeen) } : { type: ref.type, id: ref.id, unavailable: true };
    }),
  };
};

const lines = body.data.map((t) => JSON.stringify(shapeTweet(t)));
writeFileSync("bookmarks.jsonl", lines.join("\n") + "\n");
console.log(`Wrote ${lines.length} bookmarks to bookmarks.jsonl`);
