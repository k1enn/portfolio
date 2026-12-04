import type { CollectionEntry } from "astro:content";

// schema.org entry for a post in a page's ItemList (blog index, tag pages).
export const postItem = (post: CollectionEntry<"blog">) => ({
  "@type": "BlogPosting",
  "headline": post.data.title,
  "url": `https://k1en.me/blog/${post.id}/`,
  "datePublished": post.data.publishDate.toISOString(),
});
