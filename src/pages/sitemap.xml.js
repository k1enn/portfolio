import { TABS } from "../data/tabs";
import { getPosts, groupByTag, isTopic, postUrl, tagUrl } from "../utils/posts";

// Every tab, post, topic, and the privacy page, so search engines find each one (tabs can show as sitelinks).
export async function GET(context) {
  const posts = await getPosts();
  const urls = [
    ...TABS.map((t) => ({ path: t.href })),
    { path: "/privacy/" },
    ...posts.map((p) => ({ path: postUrl(p), lastmod: p.data.updatedDate ?? p.data.publishDate })),
    ...groupByTag(posts).filter(isTopic).map((g) => ({ path: tagUrl(g.label) })),
  ];
  const body = urls
    .map(({ path, lastmod }) => `  <url><loc>${new URL(path, context.site)}</loc>${lastmod ? `<lastmod>${lastmod.toISOString().slice(0, 10)}</lastmod>` : ""}</url>`)
    .join("\n");
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`,
    { headers: { "Content-Type": "application/xml" } }
  );
}
