// POST /api/view {slug, ref?, consent?} -> {n}: counts 1 view per visitor per post per UTC day.
// Visitor = first party `vid` cookie when consented, else a hash of network+UA that changes daily.
// Raw IP/UA are never stored, and dedupe rows are deleted the next day by prune/ (cron).

interface Env {
  DB: D1Database;
  SALT: string;
  ASSETS: Fetcher;
}

const SLUG = /^[\w-]{1,120}$/;
const VID = /(?:^|;\s*)vid=([0-9a-f-]{36})(?:;|$)/;
const HAS_VID = /(?:^|;\s*)vid=/;
const BOT = /bot|crawl|spider|slurp|headless|lighthouse|preview/i;
const MOBILE = /mobi|android/i;
const IP_DAY_CAP = 100;
const COOKIE = "Path=/api/; HttpOnly; Secure; SameSite=Lax; Max-Age=";

const today = () => new Date().toISOString().slice(0, 10);

export const prune = (db: D1Database) => db.prepare("DELETE FROM seen WHERE day < ?").bind(today());

const hash = async (s: string) => {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return Array.from(d.subarray(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
};

// One key per network: IPv4 as is (also when IPv4 mapped), IPv6 by its /64, since 1 host owns all of it.
const network = (ip: string) => {
  const v4 = /(?:^|:)(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (v4) return v4[1];
  const [head, tail] = ip.toLowerCase().split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":");
};

// Browsers send Sec-Fetch-Site (else Origin) on every POST; requests with neither are not browsers and could forge both.
const sameOrigin = (req: Request) => {
  const site = req.headers.get("Sec-Fetch-Site");
  if (site) return site === "same-origin";
  const origin = req.headers.get("Origin");
  return origin === null || origin === new URL(req.url).origin;
};

// External referrer host only: no path or query, nothing from our own site.
const refHost = (ref: unknown, self: string) => {
  try {
    const u = new URL(String(ref));
    return /^https?:$/.test(u.protocol) && u.hostname !== self ? u.hostname : "";
  } catch {
    return "";
  }
};

export async function handle(req: Request, env: Env): Promise<Response> {
  if (!env.SALT) return new Response(null, { status: 500 });
  if (!sameOrigin(req)) return new Response(null, { status: 403 });

  const body = await req.json<{ slug?: unknown; ref?: unknown; consent?: unknown }>().catch(() => null);
  const { slug, ref, consent: asked } = body ?? {};
  if (typeof slug !== "string" || !SLUG.test(slug)) return new Response(null, { status: 400 });

  const ip = req.headers.get("CF-Connecting-IP") ?? "";
  const ua = req.headers.get("User-Agent") ?? "";
  const cookie = req.headers.get("Cookie") ?? "";
  const day = today();
  const consent = asked === true && req.headers.get("Sec-GPC") !== "1";
  const headers = new Headers({ "Content-Type": "application/json", "Cache-Control": "no-store" });

  let vid = consent ? VID.exec(cookie)?.[1] : undefined;
  if (consent && !vid) {
    vid = crypto.randomUUID();
    headers.set("Set-Cookie", `vid=${vid}; ${COOKIE}31536000`);
  } else if (!consent && HAS_VID.test(cookie)) {
    headers.set("Set-Cookie", `vid=; ${COOKIE}0`);
  }

  const stmts: D1PreparedStatement[] = [];
  if (!BOT.test(ua)) {
    // Only real posts get rows; measured at 4 to 23ms on the preview deploy.
    const page = await env.ASSETS.fetch(new URL(`/blog/${slug}/`, req.url), { method: "HEAD" });
    if (!page.ok) return new Response(null, { status: 404, headers });
    const net = network(ip);
    const netKey = await hash(`${env.SALT}|${day}|${net}`);
    const visitor = vid ?? (await hash(`${env.SALT}|${day}|${net}|${ua}`));
    const country = (req.cf?.country as string | undefined) ?? "XX";
    stmts.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO seen (day, slug, visitor, ip, ref, country, device)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
         WHERE (SELECT COUNT(*) FROM seen WHERE day = ?1 AND ip = ?4) < ${IP_DAY_CAP}`,
      ).bind(day, slug, visitor, netKey, refHost(ref, new URL(req.url).hostname), country, MOBILE.test(ua) ? "mobile" : "desktop"),
    );
  }
  stmts.push(env.DB.prepare("SELECT n FROM views WHERE slug = ?").bind(slug));

  const res = await env.DB.batch<{ n: number }>(stmts);
  return new Response(JSON.stringify({ n: res.at(-1)!.results[0]?.n ?? 0 }), { headers });
}

export const onRequestPost: PagesFunction<Env> = ({ request, env }) => handle(request, env);
