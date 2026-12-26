import { postUrl, type Post } from "./posts";

// schema.org entry for a post in a page's ItemList (blog index, tag pages).
export const postItem = (post: Post) => ({
  "@type": "BlogPosting",
  "headline": post.data.title,
  "url": `https://k1en.me${postUrl(post)}`,
  "datePublished": post.data.publishDate.toISOString(),
});
