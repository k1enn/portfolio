---
title: "GitLab Runner is online but the job is stuck: check the tags"
description: "My GitLab job sat pending for 6 minutes with the runner online. The tag was wrong. Also: registering without sudo, the wrong executor, and DNS timeouts."
publishDate: 2026-12-26
tags: ["Homelab", "GitLab", "CI/CD", "Linux"]
draft: false
---

> **Short answer:** if the runner is online but the job is stuck, compare the tags. A runner only takes a job when it has every tag in the job's `tags:` list. Add the missing tag to the runner in Settings > CI/CD > Runners, or fix it in `.gitlab-ci.yml`. If the tags match, check that [the service is running](#runner-service-stopped-but-verify-says-valid), that you [registered with `sudo`](#registered-without-sudo-the-service-has-0-runners), and that [DNS works](#dial-tcp-lookup-gitlabcom-io-timeout).

My job sat in pending for 5 minutes and 59 seconds. The runner was online the whole
time, and the service logs had 2 warnings that sent me the wrong way.

This is lab 1 of 6 that I am doing to teach myself DevOps on my
[3 node homelab](/blog/setup-homelab/): put a self hosted GitLab Runner on a VM,
reboot it, then break it on purpose. I also broke it a few times accidentally =))))

## Job stuck: no runner can pick it up

First, I pushed a job called `runner-info`, then rebooted the VM to test recovery. The
service came back, but the job did not move. The job page said:

```text
This job is stuck because no runner can pick it up. A runner must be online and not paused.
Protected runners only pick up jobs for protected branches and tags.
The runner must also have all of the job's tags: homelab
```

![GitLab job page: runner-info is pending, with a warning that no runner can pick it up and that the runner must have the tag homelab](./images/gitlab-runner-job-stuck.webp)

I read the service logs first and found 2 warnings, about `request_concurrency`
and `listen_address`. Neither was the problem.

Eventually, I found the answer on the runner page. The runner had the tags `runner` and `vm111`.
My job asked for `homelab`. I added the tag and the job started almost immediately.

### How to fix the tags

1. Open the stuck job and read its tags on the right side.
2. Go to Settings > CI/CD, expand Runners and compare them with the tags on your runner.
3. Select Edit (the pencil), add the missing tag and save.

A job with no tags at all can get stuck too. The runner needs the
[Run untagged jobs](https://docs.gitlab.com/ci/runners/configure_runners/) checkbox for that.

### Where to look first

The warning lists everything a runner needs, so it does not tell you which part
is missing. The runner page does:

- Runner online, job stuck: compare the tags.
- Runner offline or last contact is old: check the service, then DNS.

Do not trust the word "online" too much. GitLab shows it when the runner made
contact [in the last 2 hours](https://docs.gitlab.com/ci/runners/runners_scope/),
so a runner that just died can still look online. Read the last contact time.

## Registered without sudo: the service has 0 runners

GitLab shows a `gitlab-runner register` command to copy. I pasted it as it was. It
said the runner was valid, but the system config was still empty.

The runner has [2 config files](https://docs.gitlab.com/runner/commands/), and `sudo` decides which one you get:

- Without `sudo`: `~/.gitlab-runner/config.toml`
- With `sudo`: `/etc/gitlab-runner/config.toml`

The systemd service reads the one in `/etc`, and that one had 0 runners in it. The
register command had already warned me:

```text
WARNING: Running in user-mode.
WARNING: Use sudo for system-mode:
```

I deleted the runner, created a new one and registered it again with `sudo`.

To see which file has your runner, list both:

```bash
gitlab-runner list
sudo gitlab-runner list
```

## Job passed, but on GitLab's runner instead of mine

Surprisingly, my first job passed in 5 seconds. Then I read the runner name in the log:

```text
k8s.saas-linux-small-amd64.runners-manager.gitlab.com/default
```

That is an instance runner, a machine GitLab hosts for everyone. My VM did nothing.

To stop this, go to Settings > CI/CD > Runners and turn off
[instance runners](https://docs.gitlab.com/ci/runners/runners_scope/) on the Instance tab.
It also helps to print the runner name in the job. GitLab has it in
[`CI_RUNNER_DESCRIPTION`](https://docs.gitlab.com/ci/variables/predefined_variables/).

## Exit status 127: I picked the shell executor

The [executor](https://docs.gitlab.com/runner/executors/) decides where a job runs:

- Shell runs the commands directly on the VM.
- Docker starts a new container for each job.

The lab asks for Docker. When I registered with `sudo`, I typed `shell` again.
`runner-info` still passed, because `hostname` and `whoami` work anywhere.

Luckily, I found out the next day. Lab 2 sent it 3 Python jobs and all of them failed with
exit status 127, command not found. The VM has no `pip`. I had to change
`/etc/gitlab-runner/config.toml` to this:

```toml
[[runners]]
  name = "runner"
  url = "https://gitlab.com"
  executor = "docker"
  [runners.docker]
    image = "alpine:3.22"
    privileged = false
```

An easy way to tell them apart is the hostname in the job log. With shell it is the
hostname of the VM. With Docker it is the container's own.

## Runner service stopped, but verify says valid

The last part of the lab is 3 faults: stop the service, use a wrong tag and break
DNS. I had already done the wrong tag accidentally. For the other 2 I only walked
through a diagram in my recording, so for this post Claude Code ran them on the
real VM over SSH.

When the systemd service stops, nothing asks GitLab for jobs anymore:

```text
$ sudo systemctl stop gitlab-runner
$ systemctl is-active gitlab-runner
inactive
$ systemctl is-enabled gitlab-runner
enabled
$ sudo gitlab-runner verify
Verifying runner... is valid
```

The service is stopped and `verify` still says valid. It checks that the runner can
connect to GitLab, [not that the service is using it](https://docs.gitlab.com/runner/commands/).
To know if the service is running, use `systemctl is-active`.

## dial tcp: lookup gitlab.com: i/o timeout

This is what broken DNS looks like in the runner log:

```text
WARNING: Checking for jobs... failed
dial tcp: lookup gitlab.com on 127.0.0.53:53: i/o timeout
```

The word to look for is `lookup`. The VM has a network but cannot resolve the name.
`systemctl` still said `active`, and `ping 1.1.1.1` still worked.

### Why resolvectl did not break DNS

Honestly, getting that error was harder than it should be. The lab says to point DNS at
`192.0.2.1`, an address [reserved for documentation](https://www.rfc-editor.org/info/rfc5737/):

```bash
sudo resolvectl dns eth0 192.0.2.1
```

The runner should then fail to reach GitLab. It did not. Even with the cache
flushed, `gitlab.com` resolved in 3.5 ms:

```text
$ resolvectl dns eth0
Link 2 (eth0): 192.0.2.1 192.168.1.11 1.1.1.1 ...
$ resolvectl status eth0
Current DNS Server: 1.1.1.1
```

On this VM the dead server was added in front of the ones from DHCP. It did not
replace them, and `systemd-resolved` was using one that works.

So Claude Code blocked port 53 on `eth0` with iptables rules that disappear on
reboot. For the first 20 seconds the runner logged nothing. After a service
restart, the error showed up.

## After a reboot, active does not mean ready

The lab wants the runner back online within 2 minutes of a reboot, without anyone
logging in. Mine comes back automatically, but not always that quickly:

- First reboot: the runner loaded its config 82 seconds after boot.
- Second reboot: 3 minutes 27 seconds.

The second time, the VM was mostly waiting on its disk. I/O pressure was above
90%, and snap and Docker took more than a minute each to start. For a while systemd
said the runner was `active` when it had not loaded its config yet, and the first
request to GitLab timed out. The next requests worked without a restart.

## My setup, and the VM I could not log in to

If you want to build the same thing:

- 1 VM on Proxmox with [Docker Engine](https://docs.docker.com/engine/install/ubuntu/) and
  [GitLab Runner](https://docs.gitlab.com/runner/install/linux-repository/) from the official
  package repositories. The lab asks for Ubuntu 24.04, my template is 22.04.
- Docker executor, default image `alpine:3.22`, `privileged = false`.
- The runner has the tag `homelab` and refuses jobs without a tag.
- SSH by key only, no other inbound port. The runner calls GitLab over HTTPS and
  asks for work, so GitLab never connects to the VM.

### Failed to start Cloud-init: Final Stage

The VM should have been a quick clone of my Ubuntu template. The console ended with this:

```text
[FAILED] Failed to start Cloud-init: Final Stage.
```

I had no IP and no way to log in. `qm config` showed the same gap in the template and
the clone: no user, no SSH key, no network config. So I fixed the template with
[cloud-init options](https://pve.proxmox.com/wiki/Cloud-Init_Support):

```bash
qm set 9000 --ciuser ubuntu --sshkeys /root/k1en.pub --ipconfig0 ip=dhcp --ciupgrade 0
```

The next clone finished cloud-init in 106 seconds. It looked frozen on the console,
but it had already booted and the login prompt had scrolled away.

### Find the VM's IP without the guest agent

The template has no guest agent, so Proxmox could not show me the IP. I took the
MAC address, pinged the whole subnet and read the ARP table:

```bash
MAC=$(qm config 111 | grep -oiE '([0-9A-F]{2}:){5}[0-9A-F]{2}')
for i in $(seq 1 254); do ping -c1 -W1 192.168.1.$i >/dev/null & done; wait
ip neigh | grep -i "$MAC"
```

## What I learned

When a job is stuck, I will open the job page and the runner page before
`journalctl`. This time they had the answer.

Green words mean less than I thought:

- `valid` means the runner can connect to GitLab.
- `active` means the process is running.
- `passed` means the script exited with 0.

None of them told me that my runner was not set up correctly.

And if you record your screen, the runner token can be on it. Delete that runner before
you upload the video.

Next up is lab 2, a real CI pipeline for a FastAPI app.
