import { getCollection, type CollectionEntry } from "astro:content";
import type { ImageMetadata } from "astro";
import { slugify } from "./slugify";

export type Post = CollectionEntry<"blog">;

// All posts, newest first. Drafts are hidden in production builds, shown in dev.
export const getPosts = async () =>
  (await getCollection("blog", ({ data }) => !import.meta.env.PROD || !data.draft)).sort(
    (a, b) => b.data.publishDate.valueOf() - a.data.publishDate.valueOf()
  );

// Posts per batch in the infinite list.
export const PAGE_SIZE = 10;

// Trailing slash: the host answers the bare path with a 308.
export const postUrl = (post: Post) => `/blog/${post.id}/`;
export const tagUrl = (tag: string) => `/tags/${slugify(tag)}/`;

// 220 words per minute, code included.
export const minutes = (post: Post) => Math.max(1, Math.round((post.body ?? "").split(/\s+/).length / 220));

// Tags with their posts, most used first.
export function groupByTag(posts: Post[]) {
  const groups = new Map<string, { slug: string; label: string; posts: Post[] }>();
  for (const post of posts)
    for (const label of post.data.tags) {
      const slug = slugify(label);
      if (!groups.has(slug)) groups.set(slug, { slug, label, posts: [] });
      groups.get(slug)!.posts.push(post);
    }
  return [...groups.values()].sort((a, b) => b.posts.length - a.posts.length);
}

// A tag page with 1 post only repeats that post, so it stays out of search and the topic list.
export const isTopic = (group: { posts: Post[] }) => group.posts.length > 1;

// The 3 posts sharing the most tags. The sort is stable, so ties stay newest first.
export function related(post: Post, posts: Post[]) {
  const shared = (p: Post) => p.data.tags.filter((t) => post.data.tags.includes(t)).length;
  return posts.filter((p) => p.id !== post.id).sort((a, b) => shared(b) - shared(a)).slice(0, 3);
}

// Post images live next to the posts, so a page needs the built asset, not the raw "./images/x.png" path.
const blogImages = import.meta.glob<{ default: ImageMetadata }>("../content/blog/images/*", { eager: true });

// First markdown image in a post body.
export function firstImage(post: Post) {
  const [, alt, src] = post.body?.match(/!\[([^\]]*)\]\(([^)\s]+)/) ?? [];
  const file = src && blogImages[src.replace("./", "../content/blog/")];
  return file ? { src: file.default, alt } : undefined;
}
