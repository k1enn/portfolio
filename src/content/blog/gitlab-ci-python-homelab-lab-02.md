---
title: "GitLab CI for Python: the day I was happy my pipeline failed"
description: "My first Python pipeline on a self hosted GitLab Runner died in 10 seconds with exit status 127. I fixed it, then broke it again on purpose."
publishDate: 2026-12-27
tags: ["Homelab", "GitLab", "CI/CD", "Python"]
draft: false
---

I spent a Saturday morning trying to get 4 jobs to turn green. Then I started breaking
them again, and the happiest moment of the whole lab was a job that failed.

Let me back up a bit. The lab is small: a FastAPI app with 5 endpoints, in a repo with
no automatic checks, so bugs keep slipping into `main`. I had to put a pipeline in front
of it that lints the code, runs the tests on Python 3.12 and 3.13, and refuses to merge
anything broken.

I'm still learning this stuff, so I had Claude Code open the whole time. My first theory
was that the VM from [lab 1](/blog/gitlab-runner-homelab-lab-01/) would pull my code and
run the app. Half right. It does pull the code, but only to test it. The app never lives
there. That VM is just the guy who picks up jobs from GitLab, runs them and reports back.

I also told Claude not to hand me the solution. That lasted about 2 minutes, and then I
asked it to write the code. I did read it afterwards, though, and I asked about the parts
I didn't get. For example, the lab says pip, but Claude was testing with uv on my laptop.
Do they clash? They don't. uv can [install Python itself](https://docs.astral.sh/uv/),
so it was handy for trying both versions.

The pipeline stayed on pip, because the lab is supposed to look like a real company
setup, and I figured that's what most people still use. To be fair, uv is already at
39% for managing dependencies in the
[2026 Python Developers Survey](https://www.jetbrains.com/lp/python-developers-survey-2026/),
so I'm not sure how long that will be true.

## Dead in 10 seconds

I cloned the repo, made a branch, pushed it, opened a merge request and went to look at
the pipeline. It was already dead. 3 jobs, 10 seconds.

![GitLab merge request page: the pipeline failed after 10 seconds, with 3 failed jobs](./images/gitlab-ci-3-failed-jobs.webp)

All 3 logs ended the same way:

```text
$ pip install -r requirements-dev.txt
bash: line 208: pip: command not found
ERROR: Job failed: exit status 127
```

127 is what a shell returns when it
[can't find the command](https://en.wikipedia.org/wiki/Exit_status). So there was no pip.
But my config asks for the `python:3.13-slim` image, and that one definitely comes with
pip, so where did it go?

The answer was a few lines higher: `Using Shell (bash) executor`. When I registered the
runner the day before, I'd picked the shell executor, which runs everything straight on
the VM. It doesn't support `image` at all, and it doesn't support `services` either.
GitLab has [a table for this](https://docs.gitlab.com/runner/executors/#compatibility-chart),
which I obviously hadn't read. I could've installed pip on the VM and called it a day,
but then the integration tests would've failed next, because they need Postgres as a
service.

So the runner had to move to Docker. It's a small edit in `/etc/gitlab-runner/config.toml`,
and naturally I got it wrong. I pasted the Docker block near the top, restarted, and the
runner complained that its URL and token were empty. I was looking right at them. They
were in the file!

It turns out the order matters. In TOML, everything under a table header belongs to that
table [until the next header](https://toml.io/en/v1.0.0#table). By pasting
`[runners.docker]` first, I'd basically given my URL and token to Docker. It has to go
after them:

```toml
[[runners]]
  name = "runner"
  url = "https://gitlab.com"
  token = "<your token>"
  executor = "docker"
  [runners.docker]
    image = "alpine:3.22"
```

I pressed retry, saw the word "docker" in the log, and went to take a break.

## Waiting in line

When I came back I thought everything had passed. Then I looked again, and 2 of the 4
jobs were still running. `unit` on Python 3.13 had waited almost 4 minutes just to start.

That confused me, because I'd already set `concurrent = 2` on the runner. (By hand, by
the way, right after learning that you can keep that file in Git and let [Ansible](https://github.com/riemers/ansible-gitlab-runner) write it
for you.) And the `unit` jobs have `needs: []`, which tells GitLab to
[start them right away](https://docs.gitlab.com/ci/yaml/needs/) without waiting for `lint`.

But those are 2 different things. `needs` is about who is allowed to start.
[`concurrent`](https://docs.gitlab.com/runner/configuration/advanced-configuration/) is
about how many jobs can run at the same time. With 4 jobs and 2 slots, somebody has to
stand in line.

And I fell for it again later. A new merge request was stuck in pending, and I was
wondering who was blocking it. Well, me. I'd just merged something into `main`, and that
pipeline was still using the runner.

## Breaking it on purpose

A green pipeline is nice, but the lab also wants proof that it can say no.

GitLab doesn't do that until you turn on
[**Pipelines must succeed**](https://docs.gitlab.com/user/project/merge_requests/auto_merge/#require-a-successful-pipeline-for-merge),
so I did, and I also locked down `main` so that
[nobody can push to it directly](https://docs.gitlab.com/user/project/repository/branches/protected/). Then I tried anyway. "You are not allowed to push
code to protected branches on this project." Perfect.

Next came a test that can't pass. It asks `/health` for the status and expects `broken`,
while the app always says `ok`. I pushed it, waited for ages, and got this:

![GitLab merge request page: the pipeline failed, 2 of 20 tests failed, and the merge is blocked because the pipeline must succeed](./images/gitlab-ci-merge-blocked.webp)

It's only 1 bad test, but it runs on both Python versions, so it counts twice. More
importantly, the merge is blocked.

And then the last one. My integration tests are supposed to talk to a real Postgres, so I
deleted the 3 lines that start it and pushed again. If that job stayed green, those tests
had been lying to me the whole time. I wanted to check on the VM while I waited, but my
SSH session just hung there, so I sat and waited.

Then it went red, and I was so happy. Who celebrates a failed job? Me, apparently.

## The question I couldn't answer

At that point every check in the lab had passed, but that doesn't mean I understood all
of it. So I asked Claude for a small interactive page of the whole
pipeline, without any explanations in it. I wanted to look at it and be able to explain
it myself.

Then I got to the interview questions at the end of the lab, and honestly, I could only
answer 1 of them: how is a cache different from artifacts? I said a cache is for running
the same job many times, and artifacts are for passing things between jobs in 1 run.

Close, but not quite. [According to the docs](https://docs.gitlab.com/ci/caching/#how-cache-is-different-from-artifacts),
a cache is for things you download, like pip packages, and other jobs can use it too. In
my pipeline, `lint`, `integration` and `unit` on 3.13 all share the same one. It also
[isn't guaranteed to be there](https://docs.gitlab.com/ci/caching/#availability-of-the-cache),
so if it's gone, the job should just take longer, not fail.

Another question was why the job finds Postgres at `postgres` and not at `localhost`.
With Docker, `localhost` is the container you're in, and Postgres is in
[a different one](https://docs.gitlab.com/ci/services/). Somebody asked the same thing on
the [Docker forum](https://forums.docker.com/t/localhost-and-docker-compose-networking-issue/23100)
in 2016. That's 10 years ago, and I still had to look it up.

For flaky tests, my guess was to find the step that fails and narrow it down as much as
possible. That still holds, but if the test is blocking everyone, the GitLab
team [puts it in quarantine](https://docs.gitlab.com/development/testing_guide/unhealthy_tests/)
first. And just rerunning it isn't a real fix. Google tried only reporting a test after 3
failures in a row, and found that it
[encourages developers to ignore the problem](https://testing.googleblog.com/2016/05/flaky-tests-at-google-and-how-we.html).

The one that really got me, though, was this: why can 1 push create 2 pipelines?

![Diagram: with an extra rule for any branch, 1 push to a branch with an open merge request creates 2 duplicate pipelines, one from the push and one from the merge request](./images/gitlab-ci-duplicate-pipelines.webp)

I read [the docs](https://docs.gitlab.com/ci/jobs/job_rules/#avoid-duplicate-pipelines)
and still didn't get it. At least I'm not alone. In 2021,
[someone on the GitLab forum](https://forum.gitlab.com/t/push-to-gitlab-triggers-one-or-two-pipelines/61070)
ran into it and was pretty sure they'd found 2 bugs.

What finally worked was saying it in my own words and getting corrected. When a branch
has an open merge request, 1 push means 2 things to GitLab: the branch has new code, and
so does the merge request. If your rules let both in, you get 2 pipelines for the same
commit.

The part I had wrong was the fix. I thought `workflow:rules` blocks one of them
afterwards. It doesn't. It [controls when pipelines are created](https://docs.gitlab.com/ci/yaml/workflow/),
so the extra one never exists in the first place. Mine only lets in merge requests,
`main` and tags:

```yaml
workflow:
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
    - if: $CI_COMMIT_BRANCH == "main"
    - if: $CI_COMMIT_TAG
```

It's 5 lines of YAML, and it took me a few tries to explain them.
