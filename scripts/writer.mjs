// Dev-only blog editor at /__write. Never part of the build: astro:server:setup only runs in `astro dev`.
import { readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import sharp from "sharp";
// shortcut: Astro's own markdown pipeline, imported as its hoisted dep (same version astro pins); add it to package.json if npm stops hoisting it.
import { createMarkdownProcessor, parseFrontmatter } from "@astrojs/markdown-remark";

const BLOG = new URL("../src/content/blog/", import.meta.url).pathname;
const PAGE = new URL("./writer.html", import.meta.url).pathname;
const LOOPBACK = ["127.0.0.1", "::1", "::ffff:127.0.0.1"];
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];
const SLUG = /^[a-z0-9-]+$/;
const MAX_UPLOAD = 30 * 1024 * 1024;

const body = (req) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_UPLOAD) reject(new Error("upload too big")), req.destroy();
      else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });

// Cap at 1280w (the largest srcset width) and keep the source format; Astro makes the webp sizes at build.
async function saveImage(buf, name) {
  const img = sharp(buf).rotate().resize({ width: 1280, withoutEnlargement: true });
  const { format } = await img.metadata();
  const enc = { png: () => img.png(), jpeg: () => img.jpeg({ quality: 90 }), webp: () => img.webp({ quality: 90 }) }[format];
  if (!enc) throw new Error(`unsupported image: ${format}`);
  const ext = format === "jpeg" ? "jpg" : format;
  const base = name.toLowerCase().replace(/\.[^.]*$/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "image";
  await mkdir(`${BLOG}images`, { recursive: true });
  let file = `${base}.${ext}`;
  for (let i = 2; existsSync(`${BLOG}images/${file}`); i++) file = `${base}-${i}.${ext}`;
  await enc().toFile(`${BLOG}images/${file}`);
  return `./images/${file}`;
}

// Live preview without saving: same pipeline and config as the real page. Images point at the source file
// through Vite's /@fs route, since the scaled versions only exist once Astro processes a saved post.
let markdownConfig, processor;
async function render(text) {
  processor ??= createMarkdownProcessor(markdownConfig);
  const { frontmatter, content } = parseFrontmatter(text);
  const { code } = await (await processor).render(content.replaceAll("](./images/", `](/@fs${BLOG}images/`));
  return JSON.stringify({ title: frontmatter.title ?? "", html: code });
}

async function handle(req, res) {
  const url = new URL(req.url, "http://x");
  const [, kind, arg] = url.pathname.split("/"); // mounted at /__write, so path is /<kind>/<arg>
  if (!kind) return res.setHeader("content-type", "text/html"), res.end(await readFile(PAGE));
  if (kind === "posts") {
    const slugs = (await readdir(BLOG)).filter((f) => f.endsWith(".md")).map((f) => f.slice(0, -3));
    return res.setHeader("content-type", "application/json"), res.end(JSON.stringify(slugs.sort()));
  }
  if (kind === "post" && SLUG.test(arg)) {
    const file = `${BLOG}${arg}.md`;
    if (req.method === "GET") return res.end(existsSync(file) ? await readFile(file) : "");
    if (req.method === "PUT") return await writeFile(file, await body(req)), res.end("ok");
  }
  if (kind === "render" && req.method === "POST") {
    return res.setHeader("content-type", "application/json"), res.end(await render(String(await body(req))));
  }
  if (kind === "image" && req.method === "POST") return res.end(await saveImage(await body(req), decodeURIComponent(arg ?? "")));
  res.statusCode = 404;
  res.end("not found");
}

export default () => ({
  name: "writer",
  hooks: {
    "astro:config:done": ({ config }) => {
      markdownConfig = config.markdown;
    },
    "astro:server:setup": ({ server, logger }) => {
      server.middlewares.use("/__write", (req, res) => {
        // Dev server listens on the LAN (host: true): only this machine may use the editor.
        // Host check blocks DNS rebinding; Origin check blocks other sites posting from ur browser.
        const host = (req.headers.host ?? "").replace(/:\d+$/, "");
        const origin = req.headers.origin;
        const sameOrigin = !origin || origin === `http://${req.headers.host}`;
        if (!LOOPBACK.includes(req.socket.remoteAddress) || !LOCAL_HOSTS.includes(host) || !sameOrigin) {
          res.statusCode = 403;
          return res.end("local only");
        }
        handle(req, res).catch((err) => {
          res.statusCode = 400;
          res.end(String(err.message));
        });
      });
      logger.info("blog editor: open /__write on localhost");
      // Load the Shiki highlighter now, so the first preview isn't the slow one.
      render("").catch(() => {});
    },
  },
});
