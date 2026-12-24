import { getCollection } from "astro:content";
import { TABS } from "../data/tabs";
import { slugify } from "../utils/slugify";

// Every tab, post, tag page, and the privacy page, so search engines find each one (tabs can show as sitelinks).
export async function GET(context) {
  const posts = await getCollection("blog", ({ data }) => !data.draft);
  const tags = new Set(posts.flatMap((p) => p.data.tags.map(slugify)));
  const urls = [
    ...TABS.map((t) => ({ path: t.href })),
    { path: "/privacy/" },
    ...posts.map((p) => ({ path: `/blog/${p.id}/`, lastmod: p.data.updatedDate ?? p.data.publishDate })),
    ...[...tags].map((t) => ({ path: `/tags/${t}/` })),
  ];
  const body = urls
    .map(({ path, lastmod }) => `  <url><loc>${new URL(path, context.site)}</loc>${lastmod ? `<lastmod>${lastmod.toISOString().slice(0, 10)}</lastmod>` : ""}</url>`)
    .join("\n");
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`,
    { headers: { "Content-Type": "application/xml" } }
  );
}
