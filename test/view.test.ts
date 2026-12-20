import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { handle } from "../functions/api/view";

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

const view = (
  body: unknown,
  { ip = "1.2.3.4", ua = UA, cookie, gpc, country = "VN" }: { ip?: string; ua?: string; cookie?: string; gpc?: boolean; country?: string } = {},
) => {
  const headers: Record<string, string> = { "CF-Connecting-IP": ip, "User-Agent": ua };
  if (cookie) headers.Cookie = cookie;
  if (gpc) headers["Sec-GPC"] = "1";
  const req = new Request("https://k1en.me/api/view", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
    cf: { country },
  });
  return handle(req, env);
};

const count = async (body: unknown, opts?: Parameters<typeof view>[1]) => {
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

  it("deletes dedupe rows from past days", async () => {
    await env.DB.prepare("INSERT INTO seen VALUES ('2000-01-01','old','v','i','','VN','desktop')").run();
    await count({ slug: "hello" });
    const days = (await env.DB.prepare("SELECT DISTINCT day FROM seen").all<{ day: string }>()).results;
    expect(days).toEqual([{ day: today() }]);
    expect((await env.DB.prepare("SELECT n FROM views WHERE slug='old'").first())).toEqual({ n: 1 });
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

  it("ignores a forged cookie value", async () => {
    const res = await view({ slug: "hello", consent: true }, { cookie: "vid=' OR 1=1 --" });
    expect(vidOf(res)).toMatch(/^[0-9a-f-]{36}$/);
  });
});
