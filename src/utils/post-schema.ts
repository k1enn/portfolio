import { postUrl, type Post } from "./posts";

// schema.org entry for a post in a page's ItemList (writing index, tag pages).
export const postItem = (post: Post) => ({
  "@type": "Article",
  "headline": post.data.title,
  "url": `https://k1en.me${postUrl(post)}`,
  "datePublished": post.data.publishDate.toISOString(),
});
