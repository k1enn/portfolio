---
title: "Proxmox cluster on old laptops: 6 problems and the fixes"
description: "I built a 3 node Proxmox cluster from 1 PC and 2 old laptops. Fixes for lid suspend, a dead CMOS battery, mixed CPUs, and Tailscale killing my DNS."
publishDate: 2026-06-25
updatedDate: 2026-12-26
tags: ["Proxmox", "Computer Networking", "Homelab"]
draft: false
---

> **In short:** Old laptops work fine as Proxmox nodes after some fixes. Set `HandleLidSwitch=ignore` so they survive a closed lid, make the node wait for NTP if its CMOS battery is dead, and use the `x86-64-v2-AES` CPU type if you want live migration. For SSH from outside, WireGuard failed on my rotating IP, so I use Tailscale.

Close the lid of a laptop and it suspends. Do that to a Proxmox node and it drops
out of the cluster. That is 1 of the 6 problems I hit while building my homelab from
1 PC and 2 old laptops.

## My 3 node setup

| Node | Machine | CPU |
| --- | --- | --- |
| `pc1` | Desktop PC, main compute | Intel Xeon E5-2686 v4 |
| `laptop1` | Dell Latitude E7240 | 4th gen Haswell |
| `laptop2` | Dell Latitude E5530 | 3rd gen Ivy Bridge |

All 3 are wired to an unmanaged gigabit switch. No Wi-Fi here, because Corosync,
the part that keeps the nodes in sync, needs
[consistent low latency](https://pve.proxmox.com/pve-docs/chapter-pvecm.html). The
laptops also bring a built-in battery, so each one has its own small UPS.

<div class="medium">

![Topology diagram: a remote client goes through the internet to the home router at 192.168.1.1, then to a gigabit switch with 3 Proxmox nodes, laptop2, laptop1 and pc1, where pc1 runs the Claude Code VM](./images/topology-diagram.png)

</div>

### Why 3 nodes and not 2

Each node has 1 vote, and the cluster needs a majority to change anything. With 3
nodes, 1 can die and the other 2 still have 2 of 3 votes. With 2 nodes, losing 1
leaves you without a majority, and the cluster goes read only.

It is like a brain with 3 personalities. 1 dies, and the other 2 still remember
everything.

### A cluster does not merge CPU and RAM

I fell for this one too. I first tried to connect all 3 to make 1 big computer.
Then I thought about it: how would they talk at CPU speed through a LAN?

A VM still runs on 1 node, with that node's CPU and RAM. What the cluster shares is
1 web dashboard, moving VMs between nodes, and failover.

## Problem 1: the laptop suspends when the lid closes

On each laptop, open `/etc/systemd/logind.conf` and add these lines under
`[Login]`:

```ini
HandleLidSwitch=ignore
HandleLidSwitchExternalPower=ignore
HandleLidSwitchDocked=ignore
```

Then apply it:

```bash
systemctl restart systemd-logind
```

The 3 lines cover battery, external power and docked, see
[logind.conf](https://manpages.debian.org/trixie/systemd/logind.conf.5.en.html).

## Problem 2: the screen stays on

Now the laptop stays awake, and so can its screen. An LLM suggested this line for
me, in `/etc/default/grub`:

```bash
GRUB_CMDLINE_LINUX_DEFAULT="quiet consoleblank=60 console=tty0 console=ttyS0,115200 "
```

It does 2 separate things:

- `consoleblank=60` blanks the console after 60 seconds with no activity.
- `console=tty0 console=ttyS0,115200` adds a serial console. I use it to get
  Xterm.js, where copy and paste is way more convenient than in noVNC.

If you only want the screen off, `consoleblank=60` is enough. The serial part is for
VMs: it goes in the GRUB config inside the VM, and the VM also needs a
[virtual serial port](https://pve.proxmox.com/wiki/Serial_Terminal).

Editing the file changes nothing until you run this and reboot:

```bash
update-grub
```

If your node boots with systemd-boot, the options go in `/etc/kernel/cmdline`
instead, and you run `proxmox-boot-tool refresh`. The
[Proxmox admin guide](https://pve.proxmox.com/pve-docs/pve-admin-guide.html#sysboot_edit_kernel_cmdline)
covers both.

A blank console can still leave the backlight on. People
[on the Proxmox forum](https://forum.proxmox.com/threads/disabling-screen-on-dell-latitude-e6330.100952/)
saw that on another Dell Latitude, and closing the lid turned it off.

## Problem 3: wrong time after reboot, dead CMOS battery

I got `laptop1` from my cousin, and its **CMOS battery is dead**. Every time it loses
power, the hardware clock goes back to a default date.

That is bad for a cluster. Proxmox
[relies on precisely synchronized time](https://pve.proxmox.com/wiki/Time_Synchronization)
between nodes. A very wrong date also breaks HTTPS, because certificates look
expired or not valid yet.

A new battery is the real repair. Without one, the node has to get the time from
the network before the cluster starts.

### Set the clock by hand first

With a wrong date, `apt-get` can fail on certificate errors. Set something close to
the current time, then check it with `date`:

```bash
date -s "2026-06-25 11:40:00"
```

### Install and configure systemd-timesyncd

Proxmox VE has used `chrony` by default since version 7. On Debian these 2 packages
conflict, so this install **removes chrony**. That is fine, you only need 1 of them.

```bash
apt-get update && apt-get install -y systemd-timesyncd
```

Edit the config:

```bash
nano /etc/systemd/timesyncd.conf
```

```ini
[Time]
NTP=time.google.com
FallbackNTP=pool.ntp.org
```

### Make the cluster wait for the correct time

```bash
systemctl daemon-reload
systemctl enable systemd-timesyncd
systemctl enable systemd-time-wait-sync.service
systemctl restart systemd-timesyncd
```

Check it:

```bash
timedatectl status
```

You want `System clock synchronized: yes` and `NTP service: active`.

### Why it works

Most of this fix was written by an LLM. When I first published this post I wrote that
I didn't know why it works, but as long as it's fine I'm cool with it =))))

Here is the why. `systemd-time-wait-sync` holds back everything ordered after
`time-sync.target` until the clock is synced. The Proxmox cluster service
[is ordered after that target](https://github.com/proxmox/pve-cluster/blob/master/debian/pve-cluster.service),
and it starts before Corosync. So the cluster only starts once the time is right.

The catch: that wait has no timeout. If `laptop1` boots with no internet, its cluster
service keeps waiting.

If you would rather keep chrony, skip the install. It ships its own version of this,
`chrony-wait.service`, which gives up after 3 minutes. I did not go that way:

```bash
systemctl enable chrony-wait.service
```

## Problem 4: live migration between different CPUs

My 3 nodes have 3 different CPU generations. With the CPU type `host`, a VM sees
exactly the CPU of the node it runs on. Live migrate it to a node that is missing
some of those CPU flags and
[the QEMU process will stop](https://pve.proxmox.com/pve-docs/chapter-qm.html#qm_cpu).

So every VM that can move gets a generic CPU type that all nodes support:

- `x86-64-v2-AES` needs Intel Westmere or newer, so all 3 nodes are fine. It is
  also the default for new VMs in the web UI.
- `x86-64-v3` needs Haswell or newer. That rules out `laptop2`.
- `kvm64` runs on almost anything, but it hides newer features like AES from the VM.

Pick `x86-64-v2-AES` unless you have a node older than that.

### Storage: no Ceph on 1 Gbps

Proxmox recommends
[at least 10 Gbps for Ceph](https://pve.proxmox.com/pve-docs/chapter-pveceph.html),
and my laptops don't have that. So each node uses its own local storage.

To get copies on another node, Proxmox has
[storage replication](https://pve.proxmox.com/pve-docs/chapter-pvesr.html). 2 things
to know before you count on it:

- It only works with ZFS, not with LVM thin.
- It runs on a schedule, every 15 minutes by default. If a node dies, HA starts the VM
  from the last sync and you lose what came after.

Take this part seriously. 6 months later
[the disk in `pc1` died](/blog/homelab-dead-disk-rescue/), and its VM disks existed in
exactly 1 place.

## Problem 5: WireGuard on a rotating home IP

I wanted SSH into the lab from outside. My first try was a plain WireGuard VPN. It
adds no company in the middle, and it
[never answers unauthenticated packets](https://www.wireguard.com/papers/wireguard.pdf), so port
scanners see nothing.

It failed because of my ISP. Viettel rotates my public IPv4 with no pattern I can
see, so the address my client connects to keeps going stale.

The usual answer is dynamic DNS, but I was not able to use another DNS like DuckDNS.
I also looked at Cloudflare Tunnel and Amazon Route 53 and didn't want extra costs.
Cloudflare Tunnel itself is
[available on all plans](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/),
so check that before you skip it like I did.

If dynamic DNS works for you, WireGuard also needs to look the name up again when
the IP changes. Its tools include a
[reresolve-dns script](https://github.com/WireGuard/wireguard-tools/tree/master/contrib/reresolve-dns)
for that.

So I went with Tailscale. I used to think it would send all my traffic through a
relay in another country. It
[tries a direct connection first](https://tailscale.com/docs/reference/connection-types)
and only uses a relay when that fails.

## Problem 6: no internet after `tailscale up`

Tailscale was easy to set up, except for 1 thing. Every time I ran `sudo tailscale up`,
I lost my internet connection. My old Tailscale setup still pointed to a DNS from
`wlan0`, and that interface no longer exists.

This fixed it:

```bash
sudo tailscale set --accept-routes=false --accept-dns=false
```

`--accept-dns=false` is the part about DNS. It stops Tailscale from
[managing DNS on that machine](https://tailscale.com/docs/reference/faq/dns-resolv-conf),
so it uses its normal DNS again. The cost is that MagicDNS names stop resolving there,
so you connect by Tailscale IP. `--accept-routes=false` ignores subnet routes from
other devices, which is already the default on Linux.

To see if you have the same problem, run `ping 1.1.1.1` and then `ping google.com`. If
only the second one fails, it is DNS.

## What I run on it: a VM for Claude Code

On `pc1` I made an Ubuntu Server VM for Claude Code. It has 8 GB of
RAM and 8 cores, to test whether the CPU holds up when around 3 users run Claude Code on
the same VM. Tailscale runs inside it, so I can SSH in from anywhere.

Later I also put a [GitLab Runner](/blog/gitlab-runner-homelab-lab-01/) on this
homelab.

## Thanks

I'm really grateful to my past instructors who were strict with me when I was learning
computer networking. Without them this blog would never have happened. Shout out to
Sơn for giving me the first idea of connecting the nodes together with basic IP and
subnet splitting.

What I learned might be a tiny slice of knowledge for you, but I'll never forget the
journey. A homelab is a hobby and real work at the same time. It gets me out of the
website routine and into infrastructure, where I control almost the whole thing end to
end and can tinker with it. Few schools teach that part of software engineering.

Thanks for making it this far.
