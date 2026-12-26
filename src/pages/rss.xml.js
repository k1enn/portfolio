import rss from "@astrojs/rss";
import { getPosts, postUrl } from "../utils/posts";

export async function GET(context) {
  const posts = await getPosts();

  return rss({
    title: "Trung Kien — Writing",
    description: "Notes on back-end development, systems, and what I learn.",
    site: context.site,
    items: posts.map((post) => ({
      title: post.data.title,
      description: post.data.description,
      pubDate: post.data.publishDate,
      link: postUrl(post),
    })),
  });
}
