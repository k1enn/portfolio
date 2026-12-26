<div align="center">

# k1en.me

A terminal themed developer portfolio and writing site, built with Astro, React islands and Cloudflare Pages + D1.

Personal site of Trung Kien. Every section is a shell tab with a fish style prompt. Fork it as a starter for your own terminal portfolio.

[![Live](https://img.shields.io/badge/live-k1en.me-1f1f1f?style=flat-square)](https://k1en.me)
[![Astro](https://img.shields.io/badge/Astro-5-BC52EE?style=flat-square&logo=astro&logoColor=white)](https://astro.build)
[![React](https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev)
[![Cloudflare Pages](https://img.shields.io/badge/Cloudflare-Pages%20%2B%20D1-F38020?style=flat-square&logo=cloudflare&logoColor=white)](https://pages.cloudflare.com)

<a href="https://k1en.me"><img src=".github/preview.png" alt="k1en.me home page" width="800"></a>

</div>

## Features

- **Terminal UI**: every section is a tab with its own URL (`~/projects`, `~/writing`, ...). A fish style prompt supports `cd`, history, autosuggest, fuzzy jump and a few easter eggs.
- **Static first**: Astro renders plain HTML. React only loads where a component needs the browser.
- **Writing**: Markdown content collection with tags, RSS, sitemap, Shiki code blocks and giscus comments.
- **Privacy aware view counter**: a Pages Function on D1 counts 1 view per visitor per post per day. Raw IP and user agent are never stored, and dedupe rows are pruned daily by a cron Worker.
- **Fast images**: WebP with 400, 800 and 1280 px variants for project shots and post images.
- **Machine readable**: per tab meta and schema.org data, `llms.txt`, `robots.txt`, sitemap.

## Tech stack

- [Astro 5](https://astro.build) with [React 18](https://react.dev) islands
- Framer Motion, React Icons
- Plain CSS with design tokens as CSS variables
- Cloudflare Pages, Pages Functions, D1, Cron Workers
- Vitest with `@cloudflare/vitest-plugin`

## Getting started

Requires Node 20+.

```bash
npm install
npm run dev       # http://localhost:4321
npm run build     # static output in dist/
npm run preview   # serve dist/
npm test          # view counter tests
```

In dev mode, a local post editor runs at `/__write`. It is never part of the build.

## Project structure

```
src/
  pages/            routes: tabs, writing (/blog), tags, rss, sitemap, 404
  components/       Astro components and React islands
  layouts/          page shell and post layout
  content/blog/     Markdown posts
  data/             profile, tabs, timeline, tech list
  scripts/          terminal shell and neofetch
  styles/           global and prose CSS
functions/api/      Pages Function: POST /api/view
migrations/         D1 schema
prune/              cron Worker that clears old dedupe rows
scripts/            image conversion and the dev post editor
test/               view counter tests
```

## Content

- **Post**: add a Markdown file to `src/content/blog/` (schema in `src/content.config.ts`), or use the editor at `/__write`.
- **Project or job**: edit `src/data/timeline.json`.
- **Tech**: edit `src/data/technologies.json`.
- **Project images**: drop them in `public/images/`, then run `node scripts/convert-images.mjs` to make the WebP variants.

## Deployment

Cloudflare Pages builds with `npm run build` and serves `dist/`. Functions in `functions/` deploy with the site.

1 time setup for the view counter:

```bash
npx wrangler d1 migrations apply portfolio-views --remote
npx wrangler pages secret put SALT
cd prune && npx wrangler deploy
```

Preview deploys write to a separate `portfolio-views-preview` database, so testing never touches live numbers.

## License

Code is [MIT](LICENSE). Posts, images and personal data are all rights reserved.
