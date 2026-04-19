import { writeFileSync } from "node:fs";

const TOKEN = process.env.X_TOKEN;
if (!TOKEN) throw new Error("Set X_TOKEN");

const me = await (await fetch("https://api.x.com/2/users/me", {
  headers: { authorization: `Bearer ${TOKEN}` },
})).json();

const params = new URLSearchParams({
  max_results: "10",
  "tweet.fields": "created_at,author_id,text,public_metrics,entities,attachments,referenced_tweets,lang,article,note_tweet",
  expansions: "author_id,attachments.media_keys,referenced_tweets.id",
  "user.fields": "name,username,verified",
  "media.fields": "type,url,preview_image_url,alt_text",
});
const body = await (await fetch(`https://api.x.com/2/users/${me.data.id}/bookmarks?${params}`, {
  headers: { authorization: `Bearer ${TOKEN}` },
})).json();

const users = Object.fromEntries((body.includes?.users ?? []).map((u) => [u.id, u]));
const media = Object.fromEntries((body.includes?.media ?? []).map((m) => [m.media_key, m]));

const lines = body.data.map((t) => {
  const author = users[t.author_id];
  const tweetMedia = (t.attachments?.media_keys ?? []).map((k) => media[k]).filter(Boolean);
  return JSON.stringify({
    id: t.id,
    created_at: t.created_at,
    text: t.text,
    lang: t.lang,
    url: author ? `https://x.com/${author.username}/status/${t.id}` : undefined,
    author: author && { id: author.id, username: author.username, name: author.name },
    metrics: t.public_metrics,
    media: tweetMedia,
    entities: t.entities,
    referenced_tweets: t.referenced_tweets,
    article: t.article,
    note_tweet: t.note_tweet,
  });
});
writeFileSync("bookmarks.jsonl", lines.join("\n") + "\n");
console.log(`Wrote ${lines.length} bookmarks`);
