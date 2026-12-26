---
title: "WebSocket ping keeps waking my hibernating Durable Object"
description: "A JSON heartbeat woke my Durable Object 144 times an hour and read the database each time. The setWebSocketAutoResponse fix, and what it does to billing."
publishDate: 2026-09-16
updatedDate: 2026-12-26
tags: ["Cloudflare", "Durable Objects", "WebSocket"]
draft: false
---

> **Short answer:** A JSON `{"type":"ping"}` is a normal message, so it wakes a
> hibernating Durable Object and runs `webSocketMessage()`. Register the same
> string with `ctx.setWebSocketAutoResponse()` in the constructor, and the
> runtime replies while the object stays asleep. Also check your class fields:
> they reset on every wake, so an in memory throttle does nothing.

## The symptom: a hibernatableWebSocket event every few seconds

I have a Durable Object that holds notification sockets. It should cost almost
nothing while idle. But Cloudflare observability for the staging worker was full
of this, roughly every 10 to 14 seconds, forever:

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

Nothing was broken. That is the heartbeat. The client sends `{"type":"ping"}`
every 25 seconds, and every ping runs a handler, writes a log line and bills
wall time.

The spacing was just browser tabs. Each tab has its own 25 second timer, and they
all land in the same object because the object id comes from the user id. 2 tabs
give a ping every 12.5 seconds on average.

The 92ms of wall time is the interesting part. A ping should be free.

## Why a JSON ping wakes the object

WebSocket has 2 kinds of ping, and only 1 is free by default:

- **Protocol ping frames.** The Cloudflare runtime
  [answers these itself](https://developers.cloudflare.com/durable-objects/best-practices/websockets/#automatic-pingpong-handling),
  and hibernation is not interrupted.
- **Application pings**, like my JSON. To the runtime this is a message like any
  other, so it wakes the object.

Browsers give JavaScript no API to send protocol pings, so web apps end up with
the second kind.

## The fix: setWebSocketAutoResponse

[`setWebSocketAutoResponse`](https://developers.cloudflare.com/durable-objects/api/state/#setwebsocketautoresponse)
registers a request and response pair. The runtime answers it without waking the
object and without billing duration.

```ts
import { DurableObject } from "cloudflare:workers";

const PING = JSON.stringify({ type: "ping" });
const PONG = JSON.stringify({ type: "pong" });

export class NotificationWebSocket extends DurableObject {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // The runtime replies. The object stays asleep. No log line, no duration.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
  }

  async fetch(request: Request): Promise<Response> {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server); // hibernation, not server.accept()
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (typeof message !== "string") return;
    const data = JSON.parse(message);

    // Safety net. Auto response matches exact bytes with no compile time check,
    // so if the client payload ever drifts this keeps the contract working.
    if (data.type === "ping") return ws.send(PONG);

    // ...real message types
  }
}
```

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

### If the object still wakes, compare the strings

The incoming message has to match the registered string exactly, and each side is
limited to 2,048 characters. Nothing type checks the 2 strings against each
other. If somebody adds a timestamp to the client payload, the match silently
stops working.

That is why the 1 line fallback stays. Without it, a drifted ping wakes the
object, the client never gets a pong, and the app starts polling over HTTP. A
silent drift should cost performance, not correctness.

## Why my in memory throttle never worked

This is the mistake behind the 92ms. The old handler also checked whether the
token was revoked, with a "throttle" so it would not read the database on every
ping:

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
instance, and hibernation throws the instance away.

Right now an object hibernates
[after 10 seconds without events](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/),
and the constructor runs again on the next one. A tab pings every 25 seconds, so
by the next ping the field is back to `0` and the check reads the database again.
Only pings less than 10 seconds apart, from several tabs, could ever hit the
throttle.

The comment describing the optimisation was written, reviewed and merged. The
optimisation never existed =))))

### Keep the state in the socket attachment

Anything you want to survive hibernation has to live in storage or in the socket
attachment:

```ts
// Survives hibernation, because the runtime stores it with the socket.
ws.serializeAttachment({ ...attachment, lastRevokeCheck: Date.now() });
```

An attachment holds
[up to 16,384 bytes](https://developers.cloudflare.com/durable-objects/best-practices/websockets/#websocketserializeattachment)
and is lost when the socket closes. In my case, though, the right answer was to
delete the check entirely.

## Can you delete the token checks from the ping?

Once the runtime answers the ping, no code of mine runs on it. So I had to know
what those checks were catching.

### Revocation: logout already closes the socket

The check was there for a stolen token staying live on an open socket. Reasonable
idea. Then I grepped for the only function that revokes a token:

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

Logout is the only path that revokes, and the same request already tells the
object to close the socket. The ping check only repeated a decision made 2 lines
earlier. If that close call ever fails, the socket still ends at token expiry.

### Expiry: an alarm does it once

The object already sets an alarm at the earliest token expiry among its sockets,
so there is nothing to poll. Now only 2 things wake the object for real work, and
both of them should:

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

One catch: the alarm is now the only thing enforcing expiry, so a token without
an `exp` claim could hold a socket with no time limit. The upgrade gate rejects
it, the same way it already rejected tokens without a `jti`:

```ts
if (!decoded.exp) return json({ error: "Invalid token" }, 401);
```

When you delete a redundant guard, something else has to carry the weight. You
should be able to point at it.

## 2 other fixes I almost shipped

### Delete the ping completely

If a push wakes the object anyway, why keep a heartbeat? Because a push only
reaches the user if the socket still exists.

Without a keepalive the idle connection gets cut and the client reconnects. That
costs a full handshake, a JWT verify, a database read against 2 tables and an
object wake, every cycle. Any notification pushed during the gap lands on zero
sockets and is lost.

### Keep a slow ping to prove the object is alive

My first instinct was a real ping every 5 minutes. I had read a blog post warning
that the edge answers protocol pings on your behalf, so a pong does not prove
your object is alive.

True, but it does not matter here:

- While the object hibernates, the **runtime** holds the socket. The object is not
  supposed to be in memory.
- When the object really shuts down, for example on a code update,
  ["WebSocket connections are terminated automatically"](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/#shutdown-behavior).
  The client gets disconnected and reconnects.

So the slow ping would have been ceremony.

## Does Cloudflare close idle WebSockets after 100 seconds?

I wrote exactly that in an internal note, then went looking for the source. I
could not find the number in Cloudflare's WebSocket docs. The
[official page](https://developers.cloudflare.com/network/websockets/#idle-timeout)
only says the connection closes when no data is transmitted in either direction
"for a period of time", and tells you to implement a heartbeat.

The 100 second figure came from third party guides and community threads, mostly
about proxied origins, not Workers. So pick an interval with a wide margin and do
not build anything clever on a number nobody published. 30 seconds it is.

## What the heartbeat cost, before and after

For 1 open socket, per hour, at 1 ping every 25 seconds:

| Caused by the heartbeat | Before | After |
| --- | --- | --- |
| Object wakes | 144 | 0 |
| Database reads | 144 | 0 |
| Billed wall time | about 13 seconds | 0 |

At 100 users with 2 tabs each, open all day and all month, that is roughly 21
million handler runs, and up to 21 million database reads, that stop happening.

The Durable Objects bill is smaller than that sounds. By the
[pricing page](https://developers.cloudflare.com/durable-objects/platform/pricing/),
20 incoming WebSocket messages count as 1 request, so 21 million pings are about
1 million requests. At 92ms each they use about 250,000 GB-s, under the 400,000
included in the paid plan.

The same page says auto responses add no duration charge. It does not clearly say
whether those pings still count as incoming messages, so I would not promise you
"free".

What you do get is an object that sleeps until a notification arrives, and logs
you can read. And for me, 2 lessons: a comment claiming an optimisation is not an
optimisation, and a guard is only doing work if you can name the case it catches.
