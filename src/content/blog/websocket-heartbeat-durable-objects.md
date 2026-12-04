---
title: "Your WebSocket heartbeat is waking a Durable Object 144 times an hour"
description: "A notification socket that cost nothing while idle, except it did not, because the heartbeat woke the object and hit the database every single time"
publishDate: 2026-09-16
tags: ["Cloudflare", "Durable Objects", "WebSocket"]
draft: false
---

## The symptom

Cloudflare observability for the staging worker was full of this, roughly every
10 to 14 seconds, forever:

```json
{
  "level": "info",
  "message": "message",
  "$workers": {
    "eventType": "hibernatableWebSocket",
    "entrypoint": "NotificationWebSocket",
    "executionModel": "durableObject",
    "event": { "webSocketEventType": "message" },
    "outcome": "ok",
    "wallTimeMs": 92,
    "cpuTimeMs": 2
  }
}
```

Nothing was broken. That is the heartbeat. The client sends
`{"type":"ping"}` every 25 seconds, and every ping wakes the Durable Object,
runs a handler, writes a log line and bills wall time.

The 10 to 14 second spacing was just 2 or 3 browser tabs, each on its own 25
second timer, all landing in the same object because the object id is derived
from the user id.

92ms of wall time for a ping is the interesting part. A ping should be free.

## Mistake 1: one message doing 3 unrelated jobs

The heartbeat had quietly accumulated 3 responsibilities:

1. **Keepalive.** An idle socket gets cut. Cloudflare's own docs say it closes a
   connection "when no data is transmitted in either direction for a period of
   time" and tells you to implement a keepalive.
2. **Liveness for the client.** Browsers give JavaScript no API to send RFC 6455
   ping frames, so apps fake it with a JSON message. No reply means the path is
   dead, and the client falls back to refetching over HTTP.
3. **Token recheck.** Somebody added expiry and revocation checks to the ping
   handler, because the ping was already there.

Jobs 1 and 2 do not need the object at all. Job 3 turned out to catch nothing.
Merging them meant paying object compute for all 3.

## Mistake 2: an in memory throttle under hibernation

This is the one that produced the 92ms.

```ts
export class NotificationWebSocket implements DurableObject {
  // "A D1 read per ping would be 1 read per socket every 25 seconds,
  // so throttle it to once a minute."
  private lastRevokeCheck = 0;

  async webSocketMessage(ws: WebSocket, message: string) {
    const data = JSON.parse(message);

    if (data.type === "ping") {
      const a = ws.deserializeAttachment();
      if (a?.exp && a.exp * 1000 <= Date.now()) return ws.close(1008, "expired");

      // Looks like a throttle. Is not a throttle.
      if (Date.now() - this.lastRevokeCheck > 60_000) {
        this.lastRevokeCheck = Date.now();
        if (await isRevoked(createDb(this.env.DB), a.jti)) {
          return ws.close(1008, "revoked");
        }
      }

      ws.send(JSON.stringify({ type: "pong", timestamp: Date.now() }));
    }
  }
}
```

Read that comment, then read the class field. `lastRevokeCheck` lives on the
instance. Hibernation evicts the instance. The constructor runs again on every
wake, so the field is back to `0` every single time a ping arrives.

The throttle never throttled anything. Every ping did a real database read. The
comment describing the optimisation was written, reviewed and merged, and the
optimisation never existed.

Anything you want to survive hibernation has to live in storage or in the
socket attachment:

```ts
// Survives hibernation, because the runtime stores it with the socket.
ws.serializeAttachment({ ...attachment, lastRevokeCheck: Date.now() });
```

Though in this case the right answer was to delete the check entirely.

## Mistake 3: a guard that guards nothing

The revocation check on the ping was defending against a stolen token staying
live on an open socket. Reasonable idea. Then I grepped for the only function
that revokes a token:

```ts
// routes/auth/index.ts, the single call site
await revokeToken(createDb(env.DB), decoded.jti, decoded.exp);

// ...and immediately below it
const stub = env.NOTIFICATION_WS.get(
  env.NOTIFICATION_WS.idFromName(`user-${userId}`),
);
waitUntil(
  stub.fetch("http://internal/close-jti", {
    method: "POST",
    body: JSON.stringify({ jti: decoded.jti }),
  }),
);
```

Logout is the only path that revokes, and it already closes the socket
synchronously. The ping check covered zero additional cases. It cost a database
read every 25 seconds to re confirm a decision made 2 lines earlier.

The expiry check was equally redundant. The object already sets an alarm at the
earliest token expiry among its sockets, so expiry is handled precisely, once,
instead of being polled.

## The fix I almost shipped, and why it was wrong

My first instinct was to keep a slow ping, say every 5 minutes, to prove the
object still holds the socket. I had read a blog post warning that the edge
answers protocol pings on your behalf, so a pong does not prove your object is
alive.

That failure mode does not exist here. Two facts from Cloudflare's docs kill it:

- While the object hibernates, the **runtime** holds the socket. The object is
  not in memory and is not supposed to be.
- On shutdown or a code deploy, "WebSocket requests are terminated automatically
  during shutdown". The client gets a close event and reconnects.

There is no state where the object is gone but the socket quietly lives on. The
slow ping would have been ceremony.

## The other fix I almost shipped: delete the ping

If push wakes the object anyway, why keep a heartbeat?

Because push can only wake the object if the socket still exists. Drop the
keepalive and the connection gets cut, then the client reconnects, and a
reconnect is far more expensive than a ping: a full handshake, a JWT verify, a
database read against 2 tables, and an object wake. Every cycle. Plus any
notification pushed during the gap lands on zero sockets and is lost.

Trading a free ping for a full handshake is a bad trade.

## The actual fix

Cloudflare has an API for exactly this. `setWebSocketAutoResponse` registers a
request and response pair that the runtime answers itself, without waking the
object and without billing duration.

```ts
import { DurableObject } from "cloudflare:workers";

const PING = JSON.stringify({ type: "ping" });
const PONG = JSON.stringify({ type: "pong" });

export class NotificationWebSocket extends DurableObject {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // The runtime replies. The object stays asleep. No log line, no billing.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
  }

  async fetch(request: Request): Promise<Response> {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server); // hibernation, not server.accept()
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string) {
    const data = JSON.parse(typeof message === "string" ? message : "");

    // Safety net. Auto response matches exact bytes with no compile time check,
    // so if the client payload ever drifts this keeps the contract working.
    if (data.type === "ping") return ws.send(PONG);

    // ...real message types
  }
}
```

Note the matching is byte exact and capped at 2048 characters per side. There is
no type checking between the string you register here and the string the client
sends. If somebody adds a timestamp to the client payload, the match silently
stops working. That is why the 1 line fallback stays: without it the message
falls through to the default branch, the object wakes, the client never gets a
pong, and the app starts polling over HTTP. A silent drift should cost you
performance, not correctness.

The client did not change at all, apart from the interval:

```ts
const WS_PING_INTERVAL = 30_000;

ws.onopen = () => {
  pingInterval = setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "ping" })); // same bytes as PING above
    }
  }, WS_PING_INTERVAL);
};
```

## What still legitimately wakes the object

Only 2 things, and both of them should:

```ts
// 1. A real notification, pushed by the queue consumer.
const stub = env.NOTIFICATION_WS.get(env.NOTIFICATION_WS.idFromName(`user-${id}`));
await stub.fetch("http://internal/push", {
  method: "POST",
  body: JSON.stringify({ notifications }),
});

// 2. The alarm, set to the earliest token expiry across all held sockets.
async alarm() {
  const now = Date.now();
  for (const ws of this.ctx.getWebSockets()) {
    const exp = ws.deserializeAttachment()?.exp;
    if (exp && exp * 1000 <= now) ws.close(1008, "token expired");
  }
  await this.rescheduleAlarm();
}
```

Because the alarm is now the only thing enforcing expiry, a token without an
`exp` claim can hold a socket forever. So the upgrade gate rejects it, the same
way it already rejected tokens without a `jti`:

```ts
if (!decoded.exp) return json({ error: "Invalid token" }, 401);
```

That is the part worth double checking whenever you delete a redundant guard.
The guard was redundant, but something else has to be carrying the weight, and
you should be able to point at it.

## What the docs do not tell you

I wrote "Cloudflare cuts idle sockets after 100 seconds" in an internal note and
then went looking for the source. It is not in Cloudflare's documentation. The
official page says only that the connection closes when no data flows "for a
period of time". The 100 second figure comes from third party guides and
community threads, mostly describing proxied origins rather than Workers.

So the existence of an idle cutoff is documented. The number is not. Pick a
heartbeat interval with a wide margin, and do not build anything clever on top of
a number nobody published. 30 seconds it is.

## The numbers

Per socket, per hour:

- Object wakes caused by the heartbeat: 144 to 0
- Database reads caused by the heartbeat: 144 to 0
- Billed wall time from the heartbeat: about 13 seconds to 0

At 100 users with 2 tabs each, that is roughly 21 million object invocations and
21 million database reads a month that simply stop happening. The object now
wakes when a notification actually arrives, which is what hibernation was for in
the first place.

The lesson is not "use auto response". It is that a comment claiming an
optimisation is not an optimisation, and a guard is only doing work if you can
name the case it catches.

---

**References**

- [Durable Objects: `DurableObjectState` API](https://developers.cloudflare.com/durable-objects/api/state/)
- [Durable Objects: use WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
- [Durable Objects: lifecycle](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/)
- [Durable Objects: pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
- [Workers best practices](https://developers.cloudflare.com/workers/best-practices/workers-best-practices/)
- [Cloudflare network: WebSockets](https://developers.cloudflare.com/network/websockets/)
