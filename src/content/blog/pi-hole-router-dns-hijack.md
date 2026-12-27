---
title: "Pi-hole at home: my router was answering for it"
description: "My Pi-hole block rules weren't really working, and my ISP still blocked sites. My router was grabbing DNS questions and answering them itself."
publishDate: 2026-12-27T09:00:00Z
tags: ["Homelab", "Pi-hole", "Computer Networking", "Proxmox"]
draft: false
---

I had a Pi-hole at home with block rules that didn't really work. I thought I knew why,
and I was only half right.

My router was handing out 2 DNS servers: the Pi-hole first, Cloudflare second. I didn't
love that, because it lets people at home skip the Pi-hole. But with only the Pi-hole, my
ISP still blocked sites at the DNS level. So Cloudflare stayed, as a backup.

Except it isn't a backup. With 2 DNS servers, devices
[may not always ask the Pi-hole](https://discourse.pi-hole.net/t/why-should-pi-hole-be-my-only-dns-server/3376),
and whatever the other one answers never touches your block lists. That was the half I
had right.

For the other half I asked Claude Code what the best practice is. It ran a few `dig`
commands from my laptop, and one of them got an answer from a server that doesn't exist.

## An answer from nowhere

This is the command. I ran it again inside the Pi-hole container:

```text
$ dig +short @192.0.2.1 cloudflare.com
104.16.133.229
104.16.132.229
```

`192.0.2.1` is an address
[reserved for examples in documentation](https://www.rfc-editor.org/rfc/rfc5737). There's
no DNS server there, so this should just time out. Something in the middle was answering.

From my laptop it was worse. Here is the same question to my own Pi-hole, asked 2 ways:

```text
$ dig +short @192.168.1.11 ad.doubleclick.net
142.250.4.148
142.250.4.149
$ dig +tcp +short @192.168.1.11 ad.doubleclick.net
0.0.0.0
```

`0.0.0.0` is the Pi-hole saying "blocked". So over TCP it worked fine. But DNS normally
uses UDP, and over UDP I was getting a real address for an ad domain, from somebody who
wasn't my Pi-hole. The Pi-hole log agreed. It had 5 queries from my laptop, and all 5 were
Claude's TCP tests.

My laptop and the Pi-hole are in the same house, on the same network. My ISP isn't
standing between them. My router is.

It's a known thing, too. The Pi-hole docs
[warn about it](https://docs.pi-hole.net/guides/dns/unbound/#recommended-test-access-to-root-servers):
some ISPs redirect DNS on port 53 to their own servers without telling you, and the
firmware on many home routers may do the same.

## Postcards

Claude explained all of this to me, and my reply was "Yo, bro, I don't understand." So I
asked for a diagram, and it came with a comparison I'm going to steal.

A normal DNS question is a postcard. Whoever carries it can read it, and can also write
the answer. The Pi-hole was sending postcards as well, to 8.8.8.8 and 1.1.1.1. So even
when a device did reach the Pi-hole, the Pi-hole's own question got grabbed on the way
out, and the site my ISP blocks stayed blocked.

![Sequence diagram: the Pi-hole sends a question to 1.1.1.1, the router grabs it and asks the ISP DNS instead, the answer comes back as blocked, and Cloudflare is never asked](./images/pi-hole-dns-before.webp)

The fix is to put the question in a sealed envelope: DNS over TLS, which Cloudflare
[supports on port 853](https://developers.cloudflare.com/1.1.1.1/encryption/dns-over-tls/).

My next question was why I can't just type 1.1.1.1 and 1.0.0.1 into the Pi-hole. Because
the [upstream setting](https://docs.pi-hole.net/ftldns/configfile/#upstreams) only takes
an address and a port, so those would be postcards again. Something else has to seal the
envelope. I already had unbound in the same container, so it got the job:

```yaml
server:
  tls-cert-bundle: /etc/ssl/certs/ca-certificates.crt
forward-zone:
  name: "."
  forward-tls-upstream: yes
  forward-addr: 1.1.1.1@853#cloudflare-dns.com
  forward-addr: 1.0.0.1@853#cloudflare-dns.com
```

The part after `#` looks like a comment, but it isn't. It's the name unbound
[checks the certificate against](https://unbound.docs.nlnetlabs.nl/en/latest/manpages/unbound.conf.html#unbound-conf-forward-forward-addr),
so my router can't just pretend to be Cloudflare.

Then the Pi-hole's upstream list went from 3 entries to 1:

```bash
pihole-FTL --config dns.upstreams '["127.0.0.1#5335"]'
```

It worked. `example.com`, which my laptop had been told lives at `192.168.1.1` (that's my
router!), now came back from the Pi-hole with its real addresses.

![Sequence diagram: the Pi-hole asks unbound, unbound sends a sealed question on port 853, the router cannot open it and passes it on, and the real address comes back from Cloudflare](./images/pi-hole-dns-after.webp)

The ad test right after it did not. It returned a real address, which is the one thing it
shouldn't do. When we tried again a bit later, everything was blocked as usual. My best
guess is timing: the Pi-hole had restarted 3 seconds earlier, and while its block list
database isn't available, it
[allows everything by default](https://docs.pi-hole.net/ftldns/configfile/#replywhenbusy).

## A second Pi-hole, properly this time

I still wanted 2 DNS servers, in case 1 dies. The second one just has to be another
Pi-hole.

I have [3 Proxmox nodes](/blog/setup-homelab/), and the Pi-hole lives on `laptop1`. So the
plan was to copy it to `laptop2` with a different IP. My router gives out addresses from
100 to 149, so after a scan to make sure nobody was using it, the copy got
`192.168.1.12`:

```bash
pct snapshot 102 clone2
pct clone 102 106 --full 1 --snapname clone2 --hostname pihole2
pct set 106 --net0 name=eth0,bridge=vmbr0,gw=192.168.1.1,ip=192.168.1.12/24,type=veth
pct migrate 106 laptop2
pct delsnapshot 102 clone2
```

The snapshot is there because the Pi-hole was running, and Proxmox
[can't fully clone a running container without one](https://forum.proxmox.com/threads/pct-clone-complains-about-missing-snapshot.107365/).
The original kept running the whole time.

This is how the 2 work together. A device can ask either one, and it doesn't matter which,
because both have the same block lists and both send sealed envelopes.

![Topology diagram: devices at home can ask Pi-hole 1 on laptop1 or Pi-hole 2 on laptop2, and each one uses its own unbound to reach Cloudflare over port 853](./images/pi-hole-topology.webp)

### When 1 of them dies

Say `laptop1` dies and takes the first Pi-hole with it. A device that asks it gets
silence, waits a bit, then asks the second one:

![Topology diagram: laptop1 is dead, so Pi-hole 1 gives no answer, and devices ask Pi-hole 2 on laptop2, which still reaches Cloudflare over port 853](./images/pi-hole-failover.webp)

The internet may feel slow, because some devices keep trying the dead one first. How long
they wait depends on the device. But ads stay blocked, and that's the difference from my
old setup. With Cloudflare as the second DNS, a dead Pi-hole meant no blocking at all.

I haven't pulled the plug on `laptop1` to test this yet. And 2 Pi-holes don't cover
everything: both still depend on the same router and on Cloudflare.

Copying 4 GB between the laptops took 6 minutes, at 11.7 MB/s. That's about what a
100 Mbps link can do, and my switch is gigabit. So that's a new problem for another day.

Then I opened the admin page of the second Pi-hole and it let me straight in. I thought
the 2 were connected somehow. Nope. The first one never had a password, so its copy didn't
have one either. Anybody on my Wi-Fi could've turned off the blocking.
[`pihole setpassword`](https://docs.pi-hole.net/main/pihole-command/#password), twice,
because they really aren't connected: a rule I add to one doesn't show up on the other.
[nebula-sync](https://github.com/lovelaze/nebula-sync) is made for that, but I haven't
tried it yet.

## One more way around it

IPv6 has its own DNS setting on my router. Mine was on "Transparent", and my laptop was
getting 2 DNS servers from my ISP next to the Pi-hole. That's another way to skip it, so
check that tab too:

![Router LAN page with IPv6 selected: the DHCPv6 server is on and DNS Mode is set to Transparent](./images/pi-hole-router-ipv6-dns.webp)

If you run a Pi-hole at home, try that first `dig` command. If you get an answer, somebody
is reading your postcards.
