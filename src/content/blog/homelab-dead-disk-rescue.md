---
title: "Proxmox stuck at initramfs: getting VMs off a dying disk"
description: "Buffer I/O error, a missing btrfs device, no boot after a power cut. How I got my VMs off a dying RAID0 disk with a live USB, ddrescue and an AI agent."
publishDate: 2026-12-24
updatedDate: 2026-12-26
tags: ["Homelab", "Proxmox", "Linux", "Incident"]
draft: false
---

> **Short answer:** if Proxmox drops to `(initramfs)` with `Buffer I/O error` lines, 1 of your disks is probably failing, so do not repair anything on it. Boot a live USB, image every disk with `ddrescue`, and get the VM disks out of the images. Then reinstall Proxmox on a healthy drive. If you need that data, power the machine off now and read [the warnings](#before-you-try-this-on-your-own-disk) first.

`pc1` disappeared from the network after a sudden power cut. I have no UPS, so
it went down hard. It is the Xeon desktop in my
[3 node Proxmox homelab](/blog/setup-homelab/), and it holds most of my lab VMs.

I turned it back on, plugged it into the TV and got this.

<div class="medium">

![Proxmox node pc1 stuck at the initramfs shell on a TV, with my laptop in front of it running Claude Code](./images/homelab-tv-initramfs.webp)

</div>

## Buffer I/O error and a missing btrfs device

```text
[   46.194602] Buffer I/O error on dev sda3, logical block 6, async page read
[   46.194741] Buffer I/O error on dev sda3, logical block 7, async page read
[   46.194888] ata2: EH complete
registered: /dev/sdb3
[   46.250106] BTRFS: device fsid 168c6426-0f99-411f-9ec3-6c987509ae8f devid 1 transid 295789 /dev/sdb3 (8:19) scanned by btrfs (495)
done.
Begin: Will now check root file system ... fsck from util-linux 2.41
[/sbin/fsck.btrfs (1) -- /dev/sdb3] fsck.btrfs -a /dev/sdb3
done.
[   46.284032] BTRFS info (device sdb3): first mount of filesystem 168c6426-0f99-411f-9ec3-6c987509ae8f
[   46.284345] BTRFS info (device sdb3): using crc32c checksum algorithm
[   46.286919] BTRFS error (device sdb3): devid 2 uuid 61001d38-4231-4fbd-873f-b5ca3330981b is missing
[   46.287264] BTRFS error (device sdb3): failed to read the system array: -2
[   46.288587] BTRFS error (device sdb3): open_ctree failed: -2
mount: mounting /dev/sdb3 on /root failed: No such file or directory
Failed to mount /dev/sdb3 as root file system.

BusyBox v1.37.0 (Debian 1:1.37.0-6+b8) built-in shell (ash)
Enter 'help' for a list of built-in commands.

(initramfs)
```

I reseated the cables and swapped the drives around. Same screen. So I decided
to ask AI =)))) and read some docs next to it.

The log has 2 facts in it:

- `Buffer I/O error on dev sda3`: the disk fails to read its first blocks.
- `devid 2 ... is missing`: btrfs cannot find 1 of the disks it needs, so
  `open_ctree` fails and there is no root to boot from.

The root filesystem was spread over 2 old laptop hard drives, and 1 of them
stopped answering properly.

## Boot a live USB and open SSH

An initramfs shell has almost no tools and no network. I already had a USB
stick with CachyOS live on it, so I booted that. The same disk complained
during boot:

```text
[  140.796320] ata2.00: exception Emask 0x0 SAct 0x0 SErr 0x50000 action 0x0
[  140.796401] ata2.00: irq_stat 0x40000001
[  140.796468] ata2: SError: { PHYRdyChg CommWake }
[  140.796542] ata2.00: failed command: READ DMA
[  140.796610] ata2.00: cmd c8/00:01:07:08:20/00:00:00:00:00/e0 tag 21 dma 512 in
[  140.796610]          res 41/04:01:07:08:20/00:00:00:00:00/e0 Emask 0x1 (device error)
[  140.796748] ata2.00: status: { DRDY ERR }
[  140.796815] ata2.00: error: { ABRT }
[  140.953460] I/O error, dev sda, sector 2099207 op 0x0:(READ) flags 0x0 phys_seg 1 prio class 2
[  140.953559] Buffer I/O error on dev sda3, logical block 7, async page read
```

It still booted, because the live system does not need that disk. On the
desktop I set a password and started SSH:

```bash
sudo passwd liveuser
sudo systemctl start sshd
ip -br addr
```

![Terminal on the CachyOS live USB: password set, sshd started, pc1 has the address 192.168.1.127](./images/homelab-live-usb-ssh.webp)

Then I copied my public key over from my laptop and let Claude Code work on
`pc1` through SSH, with root. The rule for this part was read only. No repair,
no write to either disk.

## SMART said PASSED while the disk was dying

The 500 GB WD drive was dying slowly. SMART still said `PASSED`, with 249
reallocated sectors. Sectors waiting for reallocation went up from 2 to 646
while we were reading it. Do not trust the word `PASSED`, look at the sector
counts.

I cannot prove the power cut killed it. The drive may have been failing for a
while, and the reboot is when I found out.

![Hand drawn sketch of the 2 btrfs RAID0 disks: the top one is healthy, the bottom one is dying, with a red unreadable block at its very start](./images/homelab-raid0-sketch.webp)

## Why btrfs called a readable disk missing

The very first 4 KiB of the partition was unreadable. Btrfs keeps nothing
there, [its superblock starts at 64 KiB](https://btrfs.readthedocs.io/en/latest/btrfs-man5.html).
But the tools that detect filesystems read the start of the partition first, hit
the error and gave up. So the disk was "missing" while most of it was still readable.

Pointing btrfs at the partition by hand was enough to mount it. `ro` alone is
not fully read only, because btrfs can still replay its log, so it needs
`rescue=nologreplay` too:

```bash
btrfs device scan /dev/sda3
mount -t btrfs -o ro,rescue=nologreplay,device=/dev/sda3 /dev/sdb3 /mnt/r
```

This still reads from the dying drive. If you need the data, image it first and
mount the images on another machine.

All my VM disks were there. The bad news is that data, metadata and system were
all RAID0. Half of everything lived on the dying drive, with no second copy.

## Image the failing disks with ddrescue

This was the whole plan. The picture is AI generated because me draw too bad.

![Proxmox rescue flow: both disks are imaged to the laptop with ddrescue, VM disks are rebuilt and checked there, then copied to a fresh Proxmox install on the Samsung drive](./images/homelab-rescue-flow.webp)

Copying files failed. `tar` ran into read errors straight away, in `/etc` and
in the VM disks, and every retry put more load on the drive.

Imaging worked. [ddrescue](https://www.gnu.org/software/ddrescue/manual/ddrescue_manual.html)
takes the easy parts first and comes back for the bad ones, and with a map file
it can resume. Unmount the disk before you start. We only imaged the
regions btrfs had allocated, about 80 GiB per disk.

```bash
ddrescue -d -n -b 4096 -m used.map /dev/sda3 sda3.img sda3.map
```

- `-d` reads the disk directly and skips the kernel cache.
- `-n` skips the slow scraping of bad areas. Run it again without `-n` later to
  go after those.
- `-b 4096` is the sector size, the default is 512.
- `-m used.map` limits the read to the regions in that map. Leave it out to
  image the whole partition.
- `sda3.map` is the progress file. Keep it, or you cannot resume.

Check the device name and the output path twice, `ddrescue` overwrites whatever
is at the destination. The images go on another healthy disk, mine went to the
laptop. The result:

- Samsung 320 GB: 100% read, 0 errors, 56 minutes.
- WD 500 GB: 99.99% read, 2.6 MB lost, 2 hours 13 minutes.

## Rebuild the lost btrfs metadata

The last 2.6 MB was the hard part. It is tiny, but part of it held the btrfs
index, the metadata that says which block belongs to which file. Sorting the
unreadable 4 KiB blocks by what they stored gave this:

```text
DATA      368 blocks   1.4 MB
METADATA  273 blocks   1.1 MB
SYSTEM     19 blocks   0.07 MB
```

The kernel said the same thing when it mounted the images. It wanted an index
block and found zeros:

```text
BTRFS error (device loop1 state E): bad tree block start, mirror 1 want 633012224 have 0
```

And the damage spreads. On the Kubernetes VM, the lost index blocks left 96 MB
of a 20 GB disk with no known location, while the data itself was sitting in the
image.

So I asked AI to write a script for it. Btrfs records where file data lives in 2
places, the file tree and the extent tree, and they had lost different pieces.
The Python script reads both from the images and uses 1 to fill the holes in the
other. Those 96 MB went down to 1.1 MB, and `fsck` later found nothing wrong
there.

## Check the VM disks before trusting them

`fsck` ran inside each rebuilt VM disk, on a throwaway overlay, so the
rescued files stayed untouched. The filesystems came out fine. What was gone
from the 3 VMs I cared about was a few kernel headers, 1 type stub from numpy,
2 log files and some swap. Nothing I made.

That was 3 hours in.

## Reinstall Proxmox and rejoin the cluster

The old Proxmox system had holes in `/usr` and `/etc`, so I did not try to save
it. The WD came out of the case, and Proxmox VE 9.3 went onto the Samsung alone,
with ext4 and LVM thin. No RAID0 this time.

The other 2 nodes were still up with quorum, so Pi-hole and the rest kept
running. After the update I removed the old `pc1` from the cluster and copied
the VM disks back before joining the new one:

```bash
pvecm delnode pc1           # on a healthy node
pvecm add 192.168.1.150     # on the new pc1
```

2 things from the [Proxmox cluster docs](https://pve.proxmox.com/pve-docs/chapter-pvecm.html)
before you run these. The old node must be powered off before `delnode`. And a
node that joins cannot hold any guests, and joining overwrites its `/etc/pve`, so
save your VM configs somewhere else first.

The Kubernetes control plane booted and both nodes went back to `Ready`. My
agent VM booted too. The Claude Code VM was the biggest one at 74 GB, the copy
took too long and I was going to rebuild it anyway, so I cancelled it. Jellyfin
and [GlitchTip](/blog/self-hosted-incident-report-glitchtip/) I skipped, I can set
those up again.

![Timeline of the Proxmox disk rescue: diagnosis from 12:00, imaging until 15:00, rebuild and checks, reinstall around 16:00, copying VMs back until 17:30, done at 17:45](./images/homelab-rescue-timeline.webp)

12:00 to 17:45, and most of it was waiting for old hard drives.

## Before you try this on your own disk

Please think hard before you copy this. I gave an AI agent SSH with root on a
machine with a failing disk. I was fine with that because this is a lab. My priority was getting it back for hands on
practice, and there was nothing on it I could not afford to lose. It worked
out, and it could easily not have.

If your disk has data you need:

- Power it off. Each retry on a dying drive can make it worse.
- Image it first, work on the image. Never run `btrfs check --repair` on the
  only copy. The [btrfs docs](https://btrfs.readthedocs.io/en/latest/btrfs-check.html)
  say not to use it unless a developer or an experienced user tells you to.
- If it is worth real money, stop and pay a recovery service.
- If you do let an agent in, read every command before it runs, and approve
  anything that deletes or formats by yourself.

## What I learned

RAID0 on 2 old laptop drives gives more space, and either drive dying takes the
whole thing down.

A cluster is not a backup. 3 nodes kept the lab online, but the VM disks on
`pc1` existed in exactly 1 place.

Next on the list are a weekly `vzdump` to another node, alerts on the SMART
numbers instead of the `PASSED` line, and a UPS.
