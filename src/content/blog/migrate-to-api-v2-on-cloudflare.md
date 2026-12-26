---
title: "Strangler Fig on Cloudflare Workers: legacy API to Elysia"
description: "Move a legacy API to Elysia on Cloudflare Workers 1 route at a time: service binding, wildcard fallback to the old worker, a rollback flag, and the traps."
publishDate: 2026-09-05
updatedDate: 2026-12-26
tags: ["Cloudflare", "Design Pattern", "DevOps"]
draft: false
---

> **Short answer:** Put a new Elysia worker (v2) in front of the old one (v1) and connect them with a [service binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/). Migrated routes are handled in v2. A wildcard `.all("/*")` sends everything else to `env.V1.fetch(request)`, so you can move 1 route at a time and clients keep the same API.

My old backend had no framework. Routing, validation and error handling were hand
rolled and inconsistent, and every new endpoint copied the mess of the endpoint
next to it.

A rewrite in 1 shot was too risky. So I used the
[Strangler Fig pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/strangler-fig):
stand a new app in front, move 1 route at a time, and let the old app keep serving
everything not migrated yet.

## How v2 sits in front of the old worker

<div class="medium">

![Diagram: the frontend sends HTTPS API calls to the Elysia v2 worker, whose wildcard route forwards to the v1 worker over a service binding, while WebSocket traffic goes straight to v1. Both workers share D1 and KV](./images/strangler-pattern.webp)

</div>

v1 keeps running untouched. For HTTP, clients only ever talk to v2. No dual routing
in the frontend, no path list in a CDN rule. WebSocket is the exception, more on
that below.

## Bind the old worker with a service binding

A service binding is a worker to worker call inside Cloudflare. There is no public
internet hop, no auth between the 2 workers to manage, and
[no added latency](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/)
according to the docs.

```toml
# wrangler.toml (v2 app)
name = "my-api-v2"
main = "src/index.ts"
compatibility_date = "2026-01-01"
compatibility_flags = ["nodejs_compat"]

[[services]]
binding = "V1"
service = "my-api-v1"

[[d1_databases]]
binding = "DB"
database_name = "my-api"
database_id = "..."

[env.staging]
name = "my-api-v2-staging"

[[env.staging.services]]
binding = "V1"
service = "my-api-v1-staging"

# d1_databases is not inherited, declare it again for staging
```

3 things to know about this file:

- **Deploy v1 first.** If the worker you bind to does not exist yet, the v2 deploy
  fails. Same for staging.
- **Bindings are not inherited by environments.** `env.staging` needs
  [its own copy](https://developers.cloudflare.com/workers/wrangler/environments/)
  of every binding, D1 included.
- **Elysia wants `compatibility_date` at `2025-06-01` or later.** It
  [does not need](https://elysiajs.com/integrations/cloudflare-worker) `nodejs_compat`
  itself, so keep that flag only if your own code or packages use Node APIs.

### Fix "Property 'V1' does not exist on type 'Env'"

`import { env } from "cloudflare:workers"` reads its type from `Cloudflare.Env`, so
that is the interface to extend:

```ts
// src/env.d.ts
declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    V1: Fetcher;
    JWT_SECRET: string;
    AUTH_V2?: string;
  }
}
```

Or run `npx wrangler types` and let it
[generate the types](https://developers.cloudflare.com/workers/languages/typescript/)
from your config.

## Proxy unmigrated routes with an Elysia wildcard

```ts
// src/index.ts
import { Elysia, status } from "elysia";
import { CloudflareAdapter } from "elysia/adapter/cloudflare-worker";
import { env } from "cloudflare:workers";
import { cors, stripCors } from "./plugins/cors";
import { usersRoutes } from "./routes/users";
import { authRoutes } from "./routes/auth";

const VERSION = "2.0.3";

const app = new Elysia({ adapter: CloudflareAdapter })
  .use(cors)
  .use(usersRoutes)                       // migrated
  .get("/", () => ({ status: "ok", version: VERSION }));

// Temporary flag, remove later. The end state is a plain .use(authRoutes)
// Read once at startup, see the feature flag section for the catch
if (env.AUTH_V2 === "on") app.use(authRoutes);

export default app
  .all("/*", async ({ request }) => {
    try {
      return stripCors(await env.V1.fetch(request));
    } catch (error) {
      console.error("V1 proxy error:", error);
      return status(502, { error: "Upstream service unavailable" });
    }
  })
  .compile();
```

Elysia picks routes by type, not by the order you wrote them:
[static first, then dynamic, then wildcard](https://elysiajs.com/essential/route).
So `/*` only gets what no other route matched.

I still register it last, because order does matter for hooks. An Elysia hook
[only applies to routes registered after it](https://elysiajs.com/essential/life-cycle),
so `cors` has to come before the wildcard.

The fallback also works per method. If v2 only has `POST /api/users`, then
`GET /api/users` still goes to v1. You can really move 1 endpoint, not a whole
resource.

## Give every migrated resource the same 3 files

Boring is the point.

```text
src/routes/users/
  index.ts   controller: auth, role checks, status codes
  model.ts   validation schemas only
  repo.ts    SQL only
```

```ts
// src/routes/users/repo.ts
import type { Db } from "../../db";
import { users } from "../../db/schema";
import { eq } from "drizzle-orm";

export const findByEmail = (db: Db, email: string) =>
  db.select().from(users).where(eq(users.email, email)).get();
```

```ts
// src/routes/users/model.ts
import { Elysia, t } from "elysia";

export const userModel = new Elysia({ name: "users.model" }).model({
  "user.create": t.Object({
    email: t.String({ format: "email" }),
    name: t.String({ minLength: 1 }),
  }),
});
```

```ts
// src/routes/users/index.ts
import { Elysia } from "elysia";
import { auth } from "../../plugins/auth";
import { userModel } from "./model";
import * as repo from "./repo";

export const usersRoutes = new Elysia({ name: "users", prefix: "/api/users" })
  .use(auth)
  .use(userModel)
  .get("/me", ({ user }) => user, { auth: true })
  .post("/", ({ body, db }) => repo.create(db, body), { body: "user.create" });
```

Every instance gets a `name`. When 2 routers `.use()` the same named plugin, Elysia
[dedupes it](https://elysiajs.com/essential/plugin), so its hooks do not run twice.

## Match the old response shape exactly

The new endpoint must return the same body the old one returned, field for field,
status for status. Then clients cannot tell the difference, and the frontend code
that reads those responses does not change.

Validation is where this breaks first. When a body fails the schema, Elysia answers
with 422 and its own error JSON, which is not what my old API sent. So the schema
stays loose and the check is done by hand:

```ts
// model.ts
export const missingFields = (body: Record<string, unknown>, keys: string[]) => {
  const missing = keys.filter((k) => !body[k]);
  return missing.length ? `Missing required fields: ${missing.join(", ")}` : null;
};
```

```ts
// index.ts
.post("/login", ({ body, db }) => {
  const err = missingFields(body, ["email", "password"]);
  if (err) return status(400, { success: false, message: err });
  // ...
}, { body: t.Object({ email: t.Optional(t.String()), password: t.Optional(t.String()) }) })
```

Ugly? Yes. But the contract is the contract until every client is migrated.

## Cut over and roll back with a feature flag

`AUTH_V2` is a secret, so switching auth to v2 needs no code change:

```bash
# cut over
wrangler secret put AUTH_V2 --env staging   # value: on

# roll back
wrangler secret put AUTH_V2 --env staging   # value: off
```

`wrangler secret put` still
[creates a new version and deploys it](https://developers.cloudflare.com/workers/configuration/secrets/)
right away. You just skip the build and the commit.

### The catch: a flag read at startup can stay stale

My `if (env.AUTH_V2 === "on")` runs once, when the worker starts. When only a binding
changes, Cloudflare
[may reuse isolates that are already running](https://developers.cloudflare.com/workers/runtime-apis/bindings/#making-changes-to-bindings),
so some requests can keep the old value. Not what you want in a rollback.

Reading the flag on every request avoids that. Build both apps once, then choose:

```ts
const build = (authV2: boolean) => {
  const app = new Elysia({ adapter: CloudflareAdapter })
    .use(cors)
    .use(usersRoutes)
    .get("/", () => ({ status: "ok", version: VERSION }));
  if (authV2) app.use(authRoutes);
  return app.all("/*", proxyToV1).compile(); // same wildcard handler as above
};

const withAuth = build(true);
const withoutAuth = build(false);

export default {
  fetch: (request: Request, env: Cloudflare.Env) =>
    (env.AUTH_V2 === "on" ? withAuth : withoutAuth).fetch(request),
};
```

### Test the flag locally

Use `.dev.vars`. It is read at boot, so restart wrangler after editing:

```ini
# backend-v2/app/.dev.vars  (gitignored)
JWT_SECRET=same-as-v1
AUTH_V2=on
```

Then verify the flag actually did something. A flag on a service nobody calls is a
very quiet no op.

This single flag is a testing crutch, and I plan to delete it once the cutover is
done. A real setup keeps a list of endpoints allowed on v2 and checks against it.

## What actually cost me time

### WebSocket has to stay on v1

The frontend on Cloudflare Pages had 1 base URL for everything, but my v2 worker only
fronts the REST API. So I split the config: an API base URL that points at v2, and a
separate socket URL that still points at v1.

If you want to send sockets through the wildcard instead, check any helper that
rebuilds the response. A `new Response(body, { status, headers })` drops the
[`webSocket` property](https://developers.cloudflare.com/workers/runtime-apis/response/)
and the upgrade fails. Use `new Response(response.body, response)` to keep it. For keeping the socket alive after that, I wrote about
[WebSocket heartbeats on Durable Objects](/blog/websocket-heartbeat-durable-objects/).

### Pages builds from the root directory you configure

Every path in the build settings is relative to
[that directory](https://developers.cloudflare.com/pages/configuration/build-configuration/),
so know exactly which one it is. Pin the runtime too. I set `BUN_VERSION=1.4.0` as an
environment variable, otherwise Pages uses
[its own default](https://developers.cloudflare.com/pages/configuration/build-image/),
which may not match your lockfile.

### Pages should not build the backend

Pages builds the frontend only. The worker is deployed by wrangler. Leave a backend
build command there and Pages tries to build the backend and fails for no reason.

### JWT_SECRET must be identical in v1 and v2

Both apps sign and verify the same tokens. A request can start on v2, get proxied to
v1, and still has to validate. With different secrets, every proxied request looks
unauthenticated, and the error you see looks nothing like a config problem.

## The order to do it in

1. Deploy v2 with only the wildcard, so v1 still answers everything.
2. Point the API base URL at v2. Leave the socket URL on v1.
3. Move 1 route, with the same body and the same status codes.
4. Check that v2 is really the one answering, then move the next one.
5. When the wildcard gets no more traffic, v1 can go.
