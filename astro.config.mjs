import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import writer from "./scripts/writer.mjs";

// Post images render inside the ~680px prose column, not at their 1280px width.
const setImgSizes = (node) => {
  if (node.tagName === "img") node.properties.sizes = "(max-width: 680px) 100vw, 680px";
  node.children?.forEach(setImgSizes);
};

export default defineConfig({
  site: "https://k1en.me",
  integrations: [react(), writer()],
  // Markdown images get webp + srcset at build, same widths as scripts/convert-images.mjs.
  image: { layout: "constrained", breakpoints: [400, 800, 1280] },
  devToolbar: { enabled: false },
  server: { host: true, port: 4321 },
  markdown: {
    rehypePlugins: [() => setImgSizes],
    shikiConfig: {
      // Single dark theme — code panels read the same in light and dark mode.
      theme: "github-dark",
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
