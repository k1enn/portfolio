import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import writer from "./scripts/writer.mjs";

// Post images render inside the ~680px prose column, not at their 1280px width.
// The first one is near the top, so it loads right away; the rest stay lazy.
const setImgProps = () => (tree) => {
  let first = true;
  const walk = (node) => {
    if (node.tagName === "img") {
      node.properties.sizes = "(max-width: 680px) 100vw, 680px";
      node.properties.quality = 60;
      if (first) node.properties.loading = "eager";
      first = false;
    }
    node.children?.forEach(walk);
  };
  walk(tree);
};

export default defineConfig({
  site: "https://k1en.me",
  integrations: [react(), writer()],
  // Markdown images get webp + srcset at build, same widths as scripts/convert-images.mjs.
  image: { layout: "constrained", breakpoints: [400, 800, 1280] },
  devToolbar: { enabled: false },
  server: { host: true, port: 4321 },
  markdown: {
    rehypePlugins: [setImgProps],
    shikiConfig: {
      // Grays from global.css, so code follows light and dark mode.
      theme: "css-variables",
      wrap: true,
    },
  },
  build: {
    inlineStylesheets: "always",
  },
  vite: {
    ssr: {
      noExternal: ["react-icons"],
    },
  },
});
