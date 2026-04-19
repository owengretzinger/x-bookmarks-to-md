import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

mkdirSync("bookmarks", { recursive: true });

const lines = readFileSync("bookmarks.jsonl", "utf8").trim().split("\n");

const fmt = (n) => (n ?? 0).toLocaleString("en-US");

const slugify = (t) => {
  const clean = (s) =>
    (s ?? "")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/@\w+/g, "")
      .replace(/#(\w+)/g, "$1")
      .toLowerCase()
      .replace(/[^a-z0-9\s]+/g, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 6)
      .join("-");
  return clean(t.note_tweet?.text) || clean(t.text) || clean(t.article?.title) || "untitled";
};
const paragraphs = (s) => s.split(/\n+/).map((l) => l.trim()).filter(Boolean).join("\n\n");

const expandText = (text, entities) => {
  if (!text) return text;
  const replacements = [
    ...(entities?.urls ?? []).map((u) => ({ start: u.start, end: u.end, replacement: u.expanded_url ?? u.url })),
    ...(entities?.mentions ?? []).map((m) => ({ start: m.start, end: m.end, replacement: `[@${m.username}](https://x.com/${m.username})` })),
    ...(entities?.hashtags ?? []).map((h) => ({ start: h.start, end: h.end, replacement: `[#${h.tag}](https://x.com/hashtag/${h.tag})` })),
  ].sort((a, b) => b.start - a.start);
  let out = text;
  for (const { start, end, replacement } of replacements) {
    out = out.slice(0, start) + replacement + out.slice(end);
  }
  return paragraphs(out);
};

const linkifyProse = (text) =>
  text && paragraphs(
    text
      .replace(/(^|[^\w\/])@([A-Za-z0-9_]{1,15})\b/g, "$1[@$2](https://x.com/$2)")
      .replace(/(^|\s)#([A-Za-z0-9_]+)/g, "$1[#$2](https://x.com/hashtag/$2)"),
  );

const REF_VERB = { replied_to: "Replying to", quoted: "Quoting", retweeted: "Retweet of" };

const renderContent = (t) => {
  const parts = [];
  const body = t.note_tweet?.text
    ? expandText(t.note_tweet.text, t.note_tweet.entities)
    : expandText(t.text, t.entities);
  parts.push(body);
  parts.push("");
  for (const m of t.media ?? []) {
    const src = m.url ?? m.preview_image_url;
    if (src) parts.push(`![${m.type ?? "media"}](${src})`);
  }
  if (t.media?.length) parts.push("");
  if (t.article?.plain_text) {
    parts.push(`**Article: ${t.article.title ?? "Untitled"}**`);
    parts.push("");
    parts.push(linkifyProse(t.article.plain_text));
    parts.push("");
  }
  return parts;
};

const collectAncestors = (tweet, acc = new Map()) => {
  for (const ref of tweet.referenced_tweets ?? []) {
    if (ref.unavailable || !ref.id || acc.has(ref.id)) continue;
    acc.set(ref.id, ref);
    collectAncestors(ref, acc);
  }
  return acc;
};

const renderChain = (bookmark) => {
  const chain = [...collectAncestors(bookmark).values()]
    .filter((t) => t.author && t.created_at)
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  if (!chain.length) return [];
  const parts = ["## Chain", "", "*The conversation leading up to the bookmarked tweet, oldest first.*", ""];
  for (const t of chain) {
    parts.push(`### ${t.author.name} (@${t.author.username})`);
    parts.push("");
    parts.push(`*${new Date(t.created_at).toUTCString()}* · [View](${t.url})`);
    const rels = (t.referenced_tweets ?? [])
      .filter((r) => !r.unavailable)
      .map((r) => {
        const verb = REF_VERB[r.type] ?? r.type;
        const who = r.author ? `[@${r.author.username}](https://x.com/${r.author.username})` : `\`${r.id}\``;
        return `${verb} ${who}`;
      });
    if (rels.length) {
      parts.push("");
      parts.push(`_${rels.join(" · ")}_`);
    }
    parts.push("");
    parts.push(...renderContent(t));
  }
  parts.push("### Original Bookmark");
  parts.push("");
  parts.push("see ↑");
  parts.push("");
  return parts;
};

for (const line of lines) {
  const t = JSON.parse(line);
  const date = t.created_at.slice(0, 10);
  const handle = t.author?.username ?? "unknown";
  const name = t.author?.name ?? "Unknown";

  const parts = [];
  parts.push(`# ${name} (@${handle})`);
  parts.push("");
  parts.push(`*${new Date(t.created_at).toUTCString()}* · [View on X](${t.url})`);
  const rels = (t.referenced_tweets ?? [])
    .filter((r) => !r.unavailable)
    .map((r) => {
      const verb = REF_VERB[r.type] ?? r.type;
      const who = r.author ? `[@${r.author.username}](https://x.com/${r.author.username})` : `\`${r.id}\``;
      return `${verb} ${who}`;
    });
  if (rels.length) {
    parts.push("");
    parts.push(`_${rels.join(" · ")}_`);
  }
  parts.push("");
  parts.push(...renderContent(t));
  parts.push(...renderChain(t));

  const linkRows = (t.entities?.urls ?? [])
    .filter((u) => u.title || u.unwound_url)
    .map((u) => `- [${u.title ?? u.display_url}](${u.unwound_url ?? u.expanded_url})${u.description ? ` — ${u.description}` : ""}`);
  if (linkRows.length) {
    parts.push("## Links");
    parts.push(...linkRows);
    parts.push("");
  }

  const m = t.metrics ?? {};
  parts.push("## Metrics");
  parts.push(`❤️ ${fmt(m.like_count)} · 🔁 ${fmt(m.retweet_count)} · 💬 ${fmt(m.reply_count)} · 🔖 ${fmt(m.bookmark_count)} · 👁 ${fmt(m.impression_count)}`);
  parts.push("");

  const filename = `bookmarks/${date}_${handle}_${slugify(t)}.md`;
  writeFileSync(filename, parts.join("\n"));
  console.log(`Wrote ${filename}`);
}
