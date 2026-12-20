import { env } from "cloudflare:workers";
import { applyD1Migrations, createScheduledController, type D1Migration } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { handle } from "../functions/api/view";
import pruner from "../prune/index";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      SALT: string;
      MIGRATIONS: D1Migration[];
    }
  }
}

const UA = "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0";
const today = () => new Date().toISOString().slice(0, 10);

// Stand-in for the built site: every post exists except slugs starting with "missing".
const ASSETS = {
  fetch: async (u: RequestInfo | URL) => new Response(null, { status: String(u).includes("/blog/missing") ? 404 : 200 }),
} as unknown as Fetcher;

type Opts = { ip?: string; ua?: string; cookie?: string; gpc?: boolean; country?: string; extra?: Record<string, string>; salt?: string };

const view = (body: unknown, opts: Opts = {}) => {
  const { ip = "1.2.3.4", ua = UA, cookie, gpc, country = "VN", extra = {} } = opts;
  const headers: Record<string, string> = { "CF-Connecting-IP": ip, "User-Agent": ua, ...extra };
  if (cookie) headers.Cookie = cookie;
  if (gpc) headers["Sec-GPC"] = "1";
  const req = new Request("https://k1en.me/api/view", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
    cf: { country },
  });
  return handle(req, { DB: env.DB, SALT: "salt" in opts ? opts.salt! : env.SALT, ASSETS });
};

const count = async (body: unknown, opts?: Opts) => {
  const res = await view(body, opts);
  expect(res.status).toBe(200);
  return ((await res.json()) as { n: number }).n;
};

const vidOf = (res: Response) => /vid=([^;]*)/.exec(res.headers.get("Set-Cookie") ?? "")?.[1];

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.MIGRATIONS);
  await env.DB.batch(["seen", "views", "stats"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
});

describe("POST /api/view", () => {
  it("counts a view and returns the post total", async () => {
    expect(await count({ slug: "hello" })).toBe(1);
    expect(await count({ slug: "hello" }, { ip: "5.6.7.8" })).toBe(2);
    expect(await count({ slug: "other" })).toBe(1);
  });

  it("debounces the same visitor on the same post for the day", async () => {
    await count({ slug: "hello" });
    expect(await count({ slug: "hello" })).toBe(1);
  });

  it("treats a different device on the same IP as a new visitor", async () => {
    await count({ slug: "hello" });
    expect(await count({ slug: "hello" }, { ua: "Mozilla/5.0 (iPhone) Mobile Safari" })).toBe(2);
  });

  it("rejects bad input at the boundary", async () => {
    for (const body of ["not json", {}, { slug: "" }, { slug: "../etc" }, { slug: "x".repeat(121) }, { slug: 5 }]) {
      expect((await view(body)).status).toBe(400);
    }
  });

  it("does not count bots but still returns the total", async () => {
    await count({ slug: "hello" });
    expect(await count({ slug: "hello" }, { ip: "9.9.9.9", ua: "Googlebot/2.1" })).toBe(1);
  });

  it("caps counted views per IP per day", async () => {
    for (let i = 0; i < 100; i++) await count({ slug: `p${i}` });
    expect(await count({ slug: "p100" })).toBe(0);
    expect(await count({ slug: "p100" }, { ip: "5.6.7.8" })).toBe(1);
  });

  it("never stores the raw IP or user agent", async () => {
    await count({ slug: "hello", consent: true });
    await count({ slug: "hello" }, { ip: "5.6.7.8" });
    const dump = JSON.stringify((await env.DB.prepare("SELECT * FROM seen").all()).results);
    expect(dump).not.toContain("1.2.3.4");
    expect(dump).not.toContain("5.6.7.8");
    expect(dump).not.toContain("Firefox");
  });

  it("cron deletes dedupe rows from past days without any traffic", async () => {
    await env.DB.prepare("INSERT INTO seen VALUES ('2000-01-01','old','v','i','','VN','desktop')").run();
    await env.DB.prepare("INSERT INTO seen VALUES (?,'new','v','i','','VN','desktop')").bind(today()).run();
    await pruner.scheduled(createScheduledController(), env);
    const days = (await env.DB.prepare("SELECT DISTINCT day FROM seen").all<{ day: string }>()).results;
    expect(days).toEqual([{ day: today() }]);
    expect(await env.DB.prepare("SELECT n FROM views WHERE slug='old'").first()).toEqual({ n: 1 });
  });

  it("does not count slugs that are not real posts", async () => {
    expect((await view({ slug: "missing-post" })).status).toBe(404);
    expect(await env.DB.prepare("SELECT COUNT(*) AS c FROM seen").first()).toEqual({ c: 0 });
  });

  it("fails closed without a SALT", async () => {
    for (const salt of ["", undefined]) expect((await view({ slug: "hello" }, { salt: salt as string })).status).toBe(500);
    expect(await env.DB.prepare("SELECT COUNT(*) AS c FROM seen").first()).toEqual({ c: 0 });
  });

  it("aggregates referrer host, country and device", async () => {
    await count({ slug: "hello", ref: "https://news.ycombinator.com/item?id=1" });
    await count({ slug: "hello", ref: "https://k1en.me/blog/" }, { ip: "2.2.2.2", country: "US", ua: "Mozilla/5.0 (Android) Mobile" });
    await count({ slug: "hello", ref: "javascript:alert(1)" }, { ip: "3.3.3.3" });
    const rows = (await env.DB.prepare("SELECT ref, country, device, n FROM stats ORDER BY ref, country").all()).results;
    expect(rows).toEqual([
      { ref: "", country: "US", device: "mobile", n: 1 },
      { ref: "", country: "VN", device: "desktop", n: 1 },
      { ref: "news.ycombinator.com", country: "VN", device: "desktop", n: 1 },
    ]);
  });
});

describe("cookie consent", () => {
  it("sets no cookie without consent", async () => {
    const res = await view({ slug: "hello" });
    expect(res.headers.get("Set-Cookie")).toBeNull();
  });

  it("sets a scoped HttpOnly first party cookie with consent", async () => {
    const res = await view({ slug: "hello", consent: true });
    const c = res.headers.get("Set-Cookie")!;
    expect(vidOf(res)).toMatch(/^[0-9a-f-]{36}$/);
    for (const attr of ["Path=/api/", "HttpOnly", "Secure", "SameSite=Lax", "Max-Age=31536000"]) expect(c).toContain(attr);
  });

  it("dedupes a consented visitor across IP changes", async () => {
    const vid = vidOf(await view({ slug: "hello", consent: true }))!;
    expect(await count({ slug: "hello", consent: true }, { ip: "5.6.7.8", cookie: `vid=${vid}` })).toBe(1);
  });

  it("keeps an existing cookie instead of issuing a new one", async () => {
    const vid = vidOf(await view({ slug: "hello", consent: true }))!;
    const res = await view({ slug: "hello", consent: true }, { cookie: `vid=${vid}` });
    expect(res.headers.get("Set-Cookie")).toBeNull();
  });

  it("clears the cookie when consent is withdrawn", async () => {
    const res = await view({ slug: "hello" }, { cookie: "vid=6f1c1a52-0b4c-4a51-9a59-2f8e7f0f1a2b" });
    expect(res.headers.get("Set-Cookie")).toContain("Max-Age=0");
  });

  it("honors Global Privacy Control over consent", async () => {
    const res = await view({ slug: "hello", consent: true }, { gpc: true });
    expect(res.headers.get("Set-Cookie")).toBeNull();
  });

  it("leaves other cookies whose name ends in vid alone", async () => {
    const res = await view({ slug: "hello" }, { cookie: "xvid=abc; covid=1" });
    expect(res.headers.get("Set-Cookie")).toBeNull();
  });

  it("clears vid when it is not the first cookie", async () => {
    const res = await view({ slug: "hello" }, { cookie: "theme=dark; vid=6f1c1a52-0b4c-4a51-9a59-2f8e7f0f1a2b" });
    expect(res.headers.get("Set-Cookie")).toContain("Max-Age=0");
  });

  it("ignores a forged cookie value", async () => {
    const res = await view({ slug: "hello", consent: true }, { cookie: "vid=' OR 1=1 --" });
    expect(vidOf(res)).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("IP networks", () => {
  // Expected values come from RFC 4291/5952: an IPv6 host owns a whole /64, IPv4 mapped addresses are the IPv4.
  it.each([
    ["2001:db8:1:2::1", "2001:db8:1:2::ffff", true],
    ["2001:db8:1:2::1", "2001:0db8:0001:0002:0000:0000:0000:0002", true],
    ["2001:DB8:1:2::1", "2001:db8:1:2:aaaa:bbbb:cccc:dddd", true],
    ["2001:db8::1", "2001:db8:0:0:1::", true],
    ["::ffff:1.2.3.4", "1.2.3.4", true],
    ["::FFFF:1.2.3.4", "1.2.3.4", true],
    ["::ffff:1.2.3.4", "::ffff:1.2.3.5", false],
    ["2001:db8:1:2::1", "2001:db8:1:3::1", false],
    ["2001:db8::1", "2001:db8:0:1::1", false],
    ["1.2.3.4", "1.2.3.5", false],
  ])("%s then %s is the same visitor: %s", async (a, b, same) => {
    await count({ slug: "hello" }, { ip: a });
    expect(await count({ slug: "hello" }, { ip: b })).toBe(same ? 1 : 2);
  });

  it("caps a whole IPv6 /64, not each address", async () => {
    for (let i = 0; i < 100; i++) await count({ slug: `p${i}` }, { ip: `2001:db8:1:2::${i.toString(16)}` });
    expect(await count({ slug: "p100" }, { ip: "2001:db8:1:2:ffff::1" })).toBe(0);
    expect(await count({ slug: "p100" }, { ip: "2001:db8:1:3::1" })).toBe(1);
  });
});

describe("cross site requests", () => {
  // Header values captured from real Chromium and Firefox against the preview deploy.
  it.each([
    [{ "Sec-Fetch-Site": "same-origin", Origin: "https://k1en.me" }, 200],
    [{ Origin: "https://k1en.me" }, 200],
    [{}, 200],
    [{ "Sec-Fetch-Site": "cross-site", Origin: "https://evil.example" }, 403],
    [{ "Sec-Fetch-Site": "same-site", Origin: "https://x.k1en.me" }, 403],
    [{ "Sec-Fetch-Site": "none" }, 403],
    [{ Origin: "https://evil.example" }, 403],
    [{ Origin: "null" }, 403],
  ])("%o -> %i", async (extra, status) => {
    expect((await view({ slug: "hello" }, { extra })).status).toBe(status);
    expect(await env.DB.prepare("SELECT COUNT(*) AS c FROM views").first()).toEqual({ c: status === 200 ? 1 : 0 });
  });
});
