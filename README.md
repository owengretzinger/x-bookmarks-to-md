# X Bookmarks Indexer

Pulls your X bookmarks via the X API v2 and renders them as markdown files. JSONL is the source of truth; markdown is the pretty output.

## Example

Raw markdown output for one bookmark (see [`examples/example.md`](./examples/example.md) for the rendered version):

````markdown
# owen (@owengretzinger)

*Sun, 19 Apr 2026 02:30:39 GMT* · [View on X](https://x.com/owengretzinger/status/2045691516140519781)

_Quoting [@XDevelopers](https://x.com/XDevelopers)_

now that owned reads are ~free, i set up my openclaw to automatically index everything i bookmark to md files

immensely valuable context if you're putting together something like [@karpathy](https://x.com/karpathy)'s LLM knowledge base https://x.com/owengretzinger/status/2045691516140519781/photo/1 https://twitter.com/XDevelopers/status/2044919376273436727

![photo](https://pbs.twimg.com/media/HGPBbmPWwAA1h3Q.jpg)

## Chain

*The conversation leading up to the bookmarked tweet, oldest first.*

### Developers (@XDevelopers)

*Thu, 16 Apr 2026 23:22:26 GMT* · [View](https://x.com/XDevelopers/status/2044919376273436727)

_Replying to [@XDevelopers](https://x.com/XDevelopers)_

Owned Reads are discounted at $0.001 per resource.

Your developer app can now access your own posts, bookmarks, followers, likes, lists &amp; more at a lower cost!

### Developers (@XDevelopers)

*Thu, 16 Apr 2026 23:22:26 GMT* · [View](https://x.com/XDevelopers/status/2044919375153483812)

Our X API reached all-time-highs since we upgraded.

We are making changes to Pay-Per-Use, effective 4/20.

### Original Bookmark

see ↑

## Metrics
❤️ 5 · 🔁 0 · 💬 1 · 🔖 3 · 👁 151
````

## Files

- `bookmarks.mjs` — fetches bookmarks, walks referenced-tweet chains, writes `bookmarks.jsonl`
- `render.mjs` — reads `bookmarks.jsonl`, writes one `.md` per bookmark into `bookmarks/`
- `refetch.mjs` — one-off: re-fetch using an existing bearer token in `X_TOKEN` (skips OAuth)
- `.tokens.json` — persisted access + refresh tokens (gitignored)
- `bookmarks.jsonl` — canonical bookmark data (gitignored)
- `bookmarks/*.md` — rendered files, named `YYYY-MM-DD_handle_first-few-words.md` (gitignored)

## Prerequisites

- An X account (the one whose bookmarks you want to index)
- A credit card — X's API is consumption-based, ~$0.00025 per tweet read ($5 lasts for tens of thousands of bookmarks)
- Node.js 22+ (for native `fetch`)
- macOS/Linux shell (the script uses `open` to launch the browser; on Linux replace with `xdg-open`)

## Setup

Budget 10–15 minutes.

### 1. Log into the X Developer Console

1. Go to https://console.x.com
2. Sign in with the X account whose bookmarks you want to index. **This is important** — the OAuth flow later will authorize *this* user's bookmarks.
3. If it's a brand-new dev account, X may walk you through an intro flow. Accept terms.

### 2. Create a developer app

1. Left sidebar → **Apps** → **Create App**
2. Give it a name (e.g., `my-bookmark-indexer`)
3. Click into the new app.

### 3. Move the app from "Free" to "Pay Per Use"

**⚠️ This is the non-obvious step that blocks everything else. Don't skip.**

Apps created via console.x.com default to the "Free" package, which silently blocks all v2 API endpoints with a `client-not-enrolled` error — even with credits loaded.

1. Apps page → **Manage apps**
2. Each app shows a **Move to package** button
3. Click **Move to package** on your app
4. Dialog:
   - Package: **Pay Per Use**
   - Environment: **Development** (fine for personal use)
5. Click **Move to Pay Per Use**, then **Done**

The app should now appear under "Pay Per Use" instead of "Free".

### 4. Add credits

1. Left sidebar → **Billing → Credits → Purchase credits**
2. Add a payment method if you haven't
3. Buy the minimum (typically $5 or $25). This covers ~20,000–100,000 bookmark reads.
4. Optionally enable **Auto Recharge**.

Confirm balance shows non-zero under **Billing → Credits**.

### 5. Configure user authentication settings

1. Apps page → your app → **User authentication settings → Set up**
2. Fill in:
   - **App permissions:** Read and write and Direct message
   - **Type of App:** **Web App, Automated App or Bot** ← gives you a **Confidential client** with a Client Secret (the script assumes confidential)
   - **Callback URI:** `http://localhost:3000/callback`
   - **Website URL:** any valid URL
3. **Save Changes**
4. A dialog appears: **"Did you save your OAuth 2.0 Client Secret?"**
   - **COPY BOTH IMMEDIATELY.** The Client Secret is only displayed once.
   - Store in a password manager.

### 6. Set env vars

```bash
export X_CLIENT_ID=<your-client-id>
export X_CLIENT_SECRET=<your-client-secret>
```

### 7. First run (triggers OAuth)

```bash
node bookmarks.mjs
```

What happens:

1. Script starts a local HTTP server on port 3000
2. Opens the authorization URL in your browser
3. Click **Authorize app**
4. X redirects to `http://localhost:3000/callback?code=...&state=...`
5. The local server exchanges `code` for tokens and saves them to `.tokens.json`
6. Script fetches bookmarks and writes `bookmarks.jsonl`

OAuth scopes requested: `bookmark.read tweet.read users.read offline.access`. The last one gives you a refresh_token — without it you'd browser-auth every 2 hours.

### 8. Subsequent runs (no browser)

```bash
node bookmarks.mjs   # refreshes tokens silently
node render.mjs      # writes markdown files
```

## How it works

### Auth

1. Load `.tokens.json` → if `refresh_token` present, POST to `/2/oauth2/token` with `grant_type=refresh_token`
2. On refresh failure, run the OAuth 2.0 PKCE flow in a browser
3. Save the new tokens. X rotates both tokens on each refresh.

### Fetch + chain walking

1. `GET /2/users/:id/bookmarks` with rich `tweet.fields` (including `article`, `note_tweet`) and expansions for authors, media, and referenced tweets
2. Detect `referenced_tweets` IDs that weren't already returned in `includes.tweets`
3. Batch-fetch them via `GET /2/tweets?ids=...` with the same fields/expansions
4. Repeat until no missing IDs or depth > 10 (circular guard)
5. Serialize each bookmark as a nested tree — each tweet's `referenced_tweets` contain the full referenced tweet recursively

### Markdown rendering

- One `.md` per bookmark
- **H1**: author name + handle, timestamp, "View on X" link
- Body: expanded tweet text (t.co → real URLs, @mentions → `[@foo](https://x.com/foo)`)
- `## Article` if the tweet wraps an X long-form article (uses `article.plain_text`)
- `## Media` for photos/videos
- `## Chain` — ancestors (replied_to + quoted, recursively), oldest first
- `## Links` — rich link cards (title + description from X's URL unfurling)
- `## Metrics` — likes/retweets/replies/bookmarks/impressions

## Indexing ALL bookmarks (not just the first 10)

Current `bookmarks.mjs` only fetches `max_results=10`. To paginate through everything:

1. In the bookmarks fetch, respond to `meta.next_token` — pass it as `pagination_token` on the next call
2. Loop until no `next_token`
3. Accumulate all tweets into the `tweets` Map before chain-walking (so chain resolution is one pass, not per-page)

```js
let pagination_token;
do {
  const p = new URLSearchParams({ max_results: "100", ...fields });
  if (pagination_token) p.set("pagination_token", pagination_token);
  const res = await (await fetch(`https://api.x.com/2/users/${me.data.id}/bookmarks?${p}`, { headers: hdr })).json();
  merge(res);
  for (const t of res.data ?? []) bookmarks.push(t);
  pagination_token = res.meta?.next_token;
  await new Promise((r) => setTimeout(r, 1000));
} while (pagination_token);
```

### Incremental sync

Bookmarks are returned newest-first. After first full backfill:

1. Read existing `bookmarks.jsonl`, note the most recent bookmark ID
2. Paginate normally, but stop as soon as you hit that ID
3. Prepend new ones to the jsonl

Note: bookmarks aren't ordered by the tweet's `created_at` — they're ordered by when *you* bookmarked them. The API doesn't expose bookmark time, only tweet time. Incremental sync by ID works because the API's internal cursor is bookmark-time.

## Cost & rate limits

- Bookmarks endpoint: ~$0.00025 per tweet read
- 1000 bookmarks ≈ $0.25
- Deduplication: same tweet fetched twice within 24h only charged once
- Chain walking adds 1–3 additional `GET /2/tweets` calls per bookmark (batched up to 100 IDs at a time)

## Gotchas

1. `/2/users/me` and all v2 endpoints return `client-not-enrolled` even with credits loaded → app is in "Free" package. Move to "Pay Per Use".
2. Browser OAuth every run → `.tokens.json` missing or refresh failed.
3. `article.plain_text` uses single `\n` between paragraphs, looks mashed in markdown → `paragraphs()` helper splits on `\n+` and rejoins with `\n\n`.
4. `article.entities.mentions` positions are relative to `preview_text`, not `plain_text` → use regex-based `linkifyProse()` for article bodies; entity positions only for tweet text.
5. Long-form tweets (premium) populate `note_tweet.text` with the full body; `text` is truncated. Always prefer `note_tweet.text` when present.
6. Circular reference guard in chain walking — a tweet referencing itself would infinite-loop without the `seen` set.

## Validation

```bash
cat .tokens.json | python3 -m json.tool   # valid JSON
node bookmarks.mjs                         # "Refreshed token" + "Wrote N bookmarks"
node render.mjs                            # one "Wrote bookmarks/..." per bookmark
ls bookmarks/*.md | head
```

If `bookmarks.mjs` prints `client-not-enrolled`, you skipped Step 3 (Pay Per Use).
If it prints an auth error during token exchange, double-check Client ID/Secret env vars.
If the browser opens every run, `.tokens.json` is missing or the refresh failed.

## References

- X API v2 docs: https://docs.x.com
- Developer Console: https://console.x.com
- Bookmarks endpoint: https://docs.x.com/x-api/users/bookmarks-by-user
- OAuth 2.0 Authorization Code with PKCE: https://docs.x.com/resources/fundamentals/authentication/oauth-2-0/authorization-code
