---
title: "Cloudflare Zero Trust free plan declined my card"
description: "Zero Trust Free still needs a payment method, and my VISA got declined. What the docs say to check, plus the self hosted GlitchTip setup stuck behind it."
publishDate: 2026-10-28
updatedDate: 2026-12-26
tags: ["Homelab", "Cloudflare", "Observability", "Incident"]
draft: false
---

> **Short answer:** Yes, the Cloudflare Zero Trust Free plan asks for a payment method, even at $0. If your card is declined, check the billing address, CVC and 3D Secure, ask your bank for the reason, or try PayPal. Mine is not solved yet, so this post is the checklist plus the GlitchTip setup that got stuck behind it.

I had GlitchTip running on my homelab and wanted Cloudflare Access in front of
it. I opened Zero Trust > Access > Applications (the docs now call it Access
controls > Applications), and before I could create anything it wanted a payment
card on file.

My VISA got declined? Enough balance, card works everywhere else, high CIC
score (CIC is Vietnam's credit bureau). No explanation from Cloudflare.

## Why the free plan needs a payment method

This part is normal. The
[Zero Trust setup docs](https://developers.cloudflare.com/cloudflare-one/setup/)
say you have to enter payment details during onboarding. If you pick the Free
plan, "this step is still needed but you will not be charged".

So you cannot skip it, but it does not have to be a card.

## What to check when Cloudflare declines your card

This list comes from Cloudflare's docs on
[failed payments](https://developers.cloudflare.com/billing/troubleshoot/troubleshoot-failed-payments/).
I cannot tell you which one fixes my case, because my case is still open.

- **Billing address.** It has to match the one your bank has.
- **CVC.** Boring, but check it again.
- **3D Secure.** Some banks want you to confirm by SMS or in their app. If that
  step does not finish, the payment fails.
- **Your bank.** Cloudflare says its payment system does not know why a card was
  declined. Only the bank can tell you.
- **Another method.** PayPal, Apple Pay and Google Pay are accepted too.

You can also
[add the payment method](https://developers.cloudflare.com/billing/get-started/create-billing-profile/)
from the Billing page of your account first, then go back to Zero Trust.

## Why I did not expose GlitchTip with only a tunnel

[Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/) works on all
plans. The tunnel gets the box online, and Access is the login in front of it.
Tunnel alone would put the admin UI on the public internet with only a
password. Not doing that for a company project, lab or not.

There is a middle way on paper. `cloudflared` can
[match on the request path](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/local-management/configuration-file/),
so a tunnel could publish only the paths that receive events and leave the UI
private. I have not built that, so the lab stops here for now.

## What I was building: error alerts for 0 budget

I work remote with flexible hours. The project I maintain is used by internal
company users during office hours, so when something breaks I am usually not
looking. I wanted a page that collects errors and pushes to my phone when a
real incident happens, and stays quiet when 1 user hits 1 weird error once.

Free, of course, because they would not give me a budget. I also wanted an
excuse to poke at on prem again after the
[homelab post](/blog/setup-homelab/).

I went with GlitchTip. It speaks the Sentry protocol, so the apps use the normal
Sentry SDKs. It has a built in rule "N events of 1 issue in 60 minutes" that can
post to a Discord webhook. Discord on the phone does the push, so I write 0
alert code.

![Planned GlitchTip setup: the frontend, 2 backend Workers and the Pages build go through Cloudflare Access and Tunnel to GlitchTip on a homelab VM with Postgres and Valkey, then 5 events in 60 minutes trigger a Discord webhook and a phone push](./images/glitchtip-flow.png)

Home internet in Vietnam sits behind CGNAT, so the box has no reachable public
IP. A tunnel only makes outbound connections, so that is fine. It is also why
the whole plan leaned on Cloudflare.

## GlitchTip Docker Compose, closed by default

This half worked. I asked Claude Code to generate the compose file and a 1 shot
setup script. I gave it the GlitchTip version, which services, and what should
be reachable from where, and kept every secret out of the prompt. The output was
close to usable on the first try.

The parts that matter (this is not the full file, start from the
[official sample](https://glitchtip.com/assets/compose.sample.yml)):

```yaml
services:
  postgres:
    image: postgres:18
    command: -c max_locks_per_transaction=512
  valkey:
    image: valkey/valkey:9
    command: valkey-server --requirepass ${VALKEY_PASSWORD}
  web:
    image: glitchtip/glitchtip:6.2.6
    ports:
      - "127.0.0.1:8000:8000"
    environment:
      SERVER_ROLE: all_in_one
      ENABLE_USER_REGISTRATION: "False"
      ENABLE_ORGANIZATION_CREATION: "False"
      GLITCHTIP_RETENTION_DAYS: "30"
```

A few choices in there were on purpose:

- **Pinned image tag.** The alert behaviour I read in the source is the one I
  run. GlitchTip 7 came out after this and
  [changed roles and API token permissions](https://glitchtip.com/blog/2026-11-09-glitchtip-7-0-release),
  so read that before you bump the tag.
- **Web on `127.0.0.1` only.** The UI is not reachable from the LAN. Use Docker
  28 or newer for this,
  [older releases](https://docs.docker.com/engine/network/port-publishing/) let
  hosts on the same network reach ports published to localhost.
- **Registration off.** GlitchTip still lets the
  [first user](https://glitchtip.com/documentation/install) sign up with this
  set to `False`. So the script creates the owner account before any public
  hostname exists.
- **A real Postgres password.** The sample compose ships with
  `POSTGRES_HOST_AUTH_METHOD: "trust"`.

### Setup script: migrate, create the owner, start

The script writes the `.env` on first run, then does this:

```bash
docker compose pull
docker compose up -d postgres valkey
docker compose run --rm web ./manage.py migrate
docker compose run --rm web ./manage.py createsuperuser
docker compose up -d
curl -sI http://127.0.0.1:8000/_health/ | head -1
```

GlitchTip also runs migrations by itself on startup. Here `createsuperuser` runs
before the first start, so the tables have to exist already.

### Open the UI through SSH

The web port is loopback only, so I reached it with a port forward and opened
`http://127.0.0.1:8000` on my laptop:

```bash
ssh -L 8000:127.0.0.1:8000 glitchtip
```

This is also why the declined card left nothing exposed. The admin panel never
touched the internet.

## 1 GlitchTip project per app and environment

The app is 3 deployables: the legacy backend (v1), the new backend (v2, see the
[migration post](/blog/migrate-to-api-v2-on-cloudflare/)) and the frontend. Each
has staging and prod. That is 6:

```text
backend-v2-staging   backend-v2-prod
backend-v1-staging   backend-v1-prod
frontend-staging     frontend-prod
```

An error in staging never shows up in the prod list, and the prod alert never
fires because I broke staging on purpose. The cost is 6 alert rules to click
through once.

The 7th project is `probe`, with no alert rule. The plan is an uptime monitor
that posts a fake event to it every 60 seconds. If that request goes through,
the tunnel, the Access bypass and the GlitchTip ingest endpoint are all alive.
Without it, a dead ingest path looks exactly like a day with 0 errors.

## 2 auth tokens for source maps, staging and prod

The frontend is built by Cloudflare Pages. Browser stack traces are minified
garbage unless the source maps get uploaded to GlitchTip at build time.
`sentry-cli` inside the Pages build does that, and it needs an auth token.

In GlitchTip, Profile > Auth Tokens, I made `pages-staging` and `pages-prod`.
Both have only `project:releases` and `org:read`, no `project:write`. Each one
is for the matching Pages project, as an encrypted build variable.

2 and not 1 because if the staging token leaks through build logs or a
misconfigured project, I revoke it and prod keeps building. Same reason staging
and prod have separate DSNs.

## The VM template I could not log in to

The card was not even the first thing that stopped me =)))) In the homelab post
I made an Ubuntu 22.04 VM template for future labs. I cloned it, booted it, and
found out I forgot the username. Then I remembered I had also disabled password
login, so only a key would get me in.

The key existed somewhere. Somewhere meant 4 computers and 1 phone. 3 hours
later I found the file.

After that I needed a free address on the LAN. A bash scan is enough:

```bash
for i in $(seq 1 254); do
  ping -c 1 -W 1 192.168.1.$i >/dev/null 2>&1 && echo "192.168.1.$i up"
done
```

A machine that is off or ignores ping looks free here too, so check the DHCP
range on your router as well. I picked `192.168.1.24`. No real reason, 12 times
2 is 24. Set it as static, dropped my laptop public key into the VM, ssh works.
That VM is the `glitchtip` in the ssh command above.

## Where it stands now

When the card got declined, the VM side was ready: GlitchTip up, 7 projects, 7
DSNs and 2 tokens in the password manager. Later
[a disk in my homelab died](/blog/homelab-dead-disk-rescue/), and GlitchTip was
one of the VMs I skipped in the rescue. I can set it up again from the compose
file.

## What I learned

**Check the blockers before the fun part.** The card problem takes 2 minutes to
find on day 1. I found it last, after the VM, the compose, the projects and the
tokens were done. Next time I verify billing, account limits and DNS ownership
first, then build.

**Save the credentials of a template the moment you make it.** 2 lines in a
password manager would have saved me 3 hours. Now every template gets an entry:
image, username, which key, where the key lives.

I will update this when the card thing is solved.
