---
title: "Docker and the GitLab registry: the scanner found my token and passed anyway"
description: "I moved my Docker builds into GitLab CI and named every image after its commit. Then I leaked a fake token on purpose, and the secret detection job stayed green."
publishDate: 2026-12-27T10:00:00Z
tags: ["Homelab", "GitLab", "CI/CD", "Docker"]
draft: false
---

I pushed a GitLab token to my own repo on purpose. The scanner found it, wrote it down in
a report, and the job turned green.

The token was fake, luckily. This is lab 3, and it uses the same FastAPI app as
[lab 2](/blog/gitlab-ci-python-homelab-lab-02/). In the story, the team builds Docker
images on their laptops and nobody knows which image came from which commit. I had to move
the build into GitLab CI, so that every image can be traced back to its code, and block
any merge request with a secret in it.

A disclaimer first: the lab wants me to write all of this by hand. I asked Claude Code to
guide me through the Dockerfile line by line. It gave me line 1, and my next message was
"just generate it". I told my screen recorder that nobody writes these by hand anymore,
and then admitted that I probably should.

So I had a working Dockerfile in a few minutes, and no idea what it was for.

## What is this even for

I asked Claude that, almost word for word: I don't understand the purpose of this lab, and
why are we doing it? Later I told it to assume I know nothing and start from zero.

Here's the short version. The Dockerfile is a list of steps. Running those steps gives you
an image, which is the app packed together with Python and its libraries. When you start
an image, the running thing is a container.

I also kept mixing up the Dockerfile and `.gitlab-ci.yml`. I asked why Postgres was set to
`unused` in the Dockerfile, and it wasn't even in there. It was in the CI job that starts
the new image to see if it works:

```bash
docker run -d --name app -p 8000:8000 -e DATABASE_URL=postgresql://unused "$IMAGE"
```

The app refuses to start without a `DATABASE_URL`, but `/health` never touches the
database. So a hostname that doesn't exist is good enough for this test.

What made it click was saying it my own way: this is version control, but for images. Git
keeps the versions of my code, the registry keeps the versions of the packed app, and the
commit SHA connects the two. If a new version breaks, you start the older image again, and
you don't have to build anything.

## A whole 13 MB

The Dockerfile has 2 `FROM` lines, which makes it a
[multi stage build](https://docs.docker.com/build/building/multi-stage/). The first stage
installs the packages. The second one starts clean and only copies the result.

I wanted to see that for myself, so I asked how to check it. If the final image is clean,
`pip install` shouldn't show up in its history:

```text
$ docker history --no-trunc test-orchestrator:dev | grep -c 'pip install'
0
```

And how much did that save me? The first stage is 229.6 MB and the final image is 216.7 MB.
So, 13 MB. It pays off much more when the first stage needs a compiler, but all my
packages come prebuilt. At least I'm under the lab's limit of 250 MB.

## The runner that's allowed to do more

Every job on my runner already runs inside a container. To build an image, the job needs
Docker, so now there's a Docker inside a Docker. That only works in privileged mode, and
[GitLab's docs](https://docs.gitlab.com/ci/docker/docker_in_docker/) say this effectively
disables the container's security mechanisms.

That's why the lab wants a second runner on the same VM. The old one stays locked down, and
the new one only takes jobs with the tag `homelab-dind`. Just 1 job has it:

```text
  name = "runner"
    privileged = false
  name = "homelab-dind"
    privileged = true
```

Then the first build died before it ran a single line:

```text
ERROR: Job failed: failed to pull image "docker:29.10.2-dind" with specified policies [always]:
net/http: timeout awaiting response headers
```

I had just turned off IPv6 on my router, so I suspected myself. Then I suspected the
[Pi-hole](/blog/pi-hole-router-dns-hijack/), because these days it's always a suspect. I
opened its log, and there was my VM, asking for `registry-1.docker.io` and getting an
answer. Not the Pi-hole.

Claude tested Docker Hub from my laptop. Over IPv4 it was fine, and over IPv6 it hung 5
times out of 6. That looked like the answer, and I already had a command to turn off IPv6
on the VM, in case the same test failed there. A few minutes later, IPv6 worked 3 times
out of 3. I pressed retry and the build passed.

So I don't know what it was. But if I had pasted that command first, the retry would
probably have passed too, and I'd be telling you now that IPv6 was the problem. Even with a
good AI, you have to stay awake.

## Green means it found something

GitLab has a [ready made template](https://docs.gitlab.com/user/application_security/secret_detection/pipeline/)
for secret detection. You include it and get a job called `secret_detection`. My pipeline
has another job next to it, called `secret_gate`:

![GitLab pipeline page: 7 jobs in 3 stages, with secret_detection and secret_gate in the test stage and build waiting in the last one](./images/gitlab-docker-mr-pipeline.webp)

Why 2 jobs? Because the first one doesn't block anything. This is from its log, after I
pushed the fake token:

```text
WRN leaks found: 1
Creating report
Job succeeded
```

Succeeded! In 2023 somebody opened an issue called
[Job never fails](https://gitlab.com/gitlab-org/gitlab/-/issues/421529) and said it seems
"a bit pointless". The job only writes a JSON report. On the Free plan the merge request
[doesn't show you the findings](https://docs.gitlab.com/user/application_security/secret_detection/pipeline/#availability)
either, so you have to download the file and look inside.

Or you let another job do it. This is `secret_gate`, minus a few boring lines:

```yaml
secret_gate:
  stage: test
  image: alpine:3.22
  needs: [secret_detection]
  script:
    - apk add --no-cache jq
    - jq -e '.vulnerabilities == []' gl-secret-detection-report.json
```

If the list isn't empty, `jq -e` returns an error and the job fails. If the report is
missing, it fails too. The `needs` line makes it wait for the scanner, and GitLab draws
that for you under "Job dependencies":

![GitLab job dependencies view: a line goes from secret_detection to secret_gate, which is still waiting](./images/gitlab-secret-gate-needs.webp)

With the fake token in the merge request, `secret_gate` went red, `build` was skipped, and
the merge was blocked. It took 12 minutes to tell me no.

Deleting the token in the next commit doesn't help. Claude tried that in a copy of the
repo, and it still got caught, because the scanner goes through every commit in the merge
request. With a real token, the first step is to
[revoke it](https://docs.gitlab.com/user/application_security/secret_detection/pipeline/#remediate-a-leaked-secret).

### What if the scanner misses one

I asked if a missed secret would end up in the image. It depends on where it is. My
[`.dockerignore`](https://docs.docker.com/build/concepts/context/) blocks everything, then
lets 2 things back in:

```text
*
!requirements.txt
!app/
**/__pycache__
**/.env*
```

So a token in some random text file stays out of the image, although it's still in Git. But
a password inside `app/` gets packed, and anybody who can pull the image can read it.

And I'm exactly the person who needs this gate. GitGuardian found that commits made with
Claude Code leak secrets
[3.2% of the time](https://blog.gitguardian.com/the-state-of-secrets-sprawl-2026/), against
1.5% for all public commits on GitHub.

## 2 images, 1 commit

Claude had told me to test the fake token first and merge after that. My pipeline was
already green, so I asked, a bit annoyed, why I wasn't allowed to merge. I was mixing up 2
merge requests. The one with the fake token must never be merged. The real one was ready
the whole time.

So I merged it, the pipeline on `main` ran, and there it was in the registry, with the full
commit SHA as its name:

![GitLab container registry page: 1 tag, named with the full commit SHA 275d16e383a196bea388c1a6606fb798a863650a](./images/gitlab-registry-commit-sha.webp)

The lab also wants a proper release: when I push the Git tag `v1.0.0`, the image should be
called `1.0.0`. It's the same build job for both, and these 2 lines pick the name:

```bash
VERSION=${CI_COMMIT_TAG#v}
VERSION=${VERSION:-$CI_COMMIT_SHA}
```

The first one takes the Git tag and drops the `v`. If there's no tag, the second one uses
the commit SHA.

Of course, I forgot to push the tag before I sat down to wait for `main`. So I got to wait
twice, almost 9 minutes the second time:

![GitLab pipeline page for the tag v1.0.0: all 5 jobs passed in 8 minutes 56 seconds, and there are no secret detection jobs](./images/gitlab-docker-tag-pipeline.webp)

It has 5 jobs here instead of 7. The 2 secret jobs don't run for tags, because the pipeline
on `main` had already scanned that commit.

![GitLab container registry page: now 2 tags, with 1.0.0 published 1 minute ago](./images/gitlab-registry-version-tag.webp)

2 images now, but the registry only grew from 50.90 to 60.69 MiB. They share 4 of their 7
layers, and those are stored once. (Docker says 217 MB on my laptop because the layers are
unpacked there. In the registry they're compressed.)

The last check was to pull `1.0.0` and ask it who it is. The registry is private, so
`docker login` wanted a password, and I don't have one, I only use tokens with GitLab. Well,
the token is the password. A
[personal access token](https://docs.gitlab.com/user/packages/container_registry/authenticate_with_container_registry/)
with only `read_registry` is enough to pull.

![Terminal: docker pull and docker run of version 1.0.0 from the registry, then curl on the version endpoint returns version 1.0.0 and commit 275d16e383a196bea388c1a6606fb798a863650a](./images/gitlab-registry-pull-version.webp)

It's the same commit as in the first registry screenshot. That line of JSON is the whole
point of the lab.

## Reading while I wait

With all that waiting, I read about `CMD` and `ENTRYPOINT`, which is one of the interview
questions. My first guess was that it's something like an alias. Not really. [The docs](https://docs.docker.com/reference/dockerfile/#understand-how-cmd-and-entrypoint-interact)
say to use `ENTRYPOINT` when the container works like a program, and `CMD` for its default
arguments. So `CMD` is the part you can easily replace: whatever you type after the image
name in `docker run` goes there instead. My image only has a `CMD`.

`HEALTHCHECK` was easier. A web server can be
[stuck in an infinite loop](https://docs.docker.com/reference/dockerfile/#healthcheck) while
its process is still running, so Docker needs another way to ask. Mine calls `/health` every
10 seconds.

The lab was shorter than I expected, mostly because I didn't write it by hand. And then I
gave Claude my screen recording to help with this post, and it found the token of my new
runner in there. A real one this time, in full, on the page where GitLab shows it to you
once.

I even [warned you about that](/blog/gitlab-runner-homelab-lab-01/#what-i-learned) in lab 1.
There's no `secret_gate` for videos.

## References

These are the docs that came with the lab.

#### Dockerfile and images

- [Dockerfile reference](https://docs.docker.com/reference/dockerfile/)
- [Building best practices](https://docs.docker.com/build/building/best-practices/)
- [Multi stage builds](https://docs.docker.com/build/building/multi-stage/)
- [Build context and .dockerignore](https://docs.docker.com/build/concepts/context/#dockerignore-files)
- [Build variables](https://docs.docker.com/build/building/variables/)
- [Dockerfile ARG](https://docs.docker.com/reference/dockerfile/#arg)
- [Dockerfile USER](https://docs.docker.com/reference/dockerfile/#user)
- [Dockerfile HEALTHCHECK](https://docs.docker.com/reference/dockerfile/#healthcheck)
- [Build secrets](https://docs.docker.com/build/building/secrets/)
- [Python official image](https://hub.docker.com/_/python)
- [FastAPI in Containers](https://fastapi.tiangolo.com/deployment/docker/)
- [OCI image annotations](https://github.com/opencontainers/image-spec/blob/main/annotations.md)

#### Build cache

- [Docker build cache](https://docs.docker.com/build/cache/)
- [Build cache invalidation](https://docs.docker.com/build/cache/invalidation/)
- [Optimize cache usage in builds](https://docs.docker.com/build/cache/optimize/)
- [Cache Docker layers in Docker in Docker builds](https://docs.gitlab.com/ci/docker/docker_layer_caching/)

#### Docker CLI

- [docker buildx build](https://docs.docker.com/reference/cli/docker/buildx/build/)
- [docker container run](https://docs.docker.com/reference/cli/docker/container/run/)
- [docker image inspect](https://docs.docker.com/reference/cli/docker/image/inspect/)
- [docker image history](https://docs.docker.com/reference/cli/docker/image/history/)
- [docker login with a password from stdin](https://docs.docker.com/reference/cli/docker/login/#password-stdin)

#### Docker in Docker and runners

- [Use Docker to build Docker images](https://docs.gitlab.com/ci/docker/using_docker_build/)
- [Docker official image (dind)](https://hub.docker.com/_/docker)
- [Services](https://docs.gitlab.com/ci/services/)
- [Registering runners](https://docs.gitlab.com/runner/register/)
- [Manage runners](https://docs.gitlab.com/ci/runners/runners_scope/)
- [Configuring runners](https://docs.gitlab.com/ci/runners/configure_runners/)
- [Runner config.toml](https://docs.gitlab.com/runner/configuration/advanced-configuration/)
- [Docker executor](https://docs.gitlab.com/runner/executors/docker/)
- [Security for self managed runners](https://docs.gitlab.com/runner/security/#usage-of-docker-executor)
- [Docker Engine security](https://docs.docker.com/engine/security/)
- [Rootless mode](https://docs.docker.com/engine/security/rootless/)
- [OWASP Docker Security](https://cheatsheetseries.owasp.org/cheatsheets/Docker_Security_Cheat_Sheet.html)

#### GitLab Container Registry

- [GitLab container registry](https://docs.gitlab.com/user/packages/container_registry/)
- [Authenticate with the container registry](https://docs.gitlab.com/user/packages/container_registry/authenticate_with_container_registry/)
- [Build and push container images](https://docs.gitlab.com/user/packages/container_registry/build_and_push_images/)
- [Container registry administration](https://docs.gitlab.com/administration/packages/container_registry/)

#### Pipeline

- [CI/CD YAML syntax reference](https://docs.gitlab.com/ci/yaml/)
- [stages](https://docs.gitlab.com/ci/yaml/#stages)
- [needs](https://docs.gitlab.com/ci/yaml/#needs)
- [tags](https://docs.gitlab.com/ci/yaml/#tags)
- [workflow](https://docs.gitlab.com/ci/yaml/workflow/)
- [Job rules](https://docs.gitlab.com/ci/jobs/job_rules/)
- [Merge request pipelines](https://docs.gitlab.com/ci/pipelines/merge_request_pipelines/)
- [Predefined CI/CD variables](https://docs.gitlab.com/ci/variables/predefined_variables/)
- [Job artifacts](https://docs.gitlab.com/ci/jobs/job_artifacts/)
- [Scripts and job logs](https://docs.gitlab.com/ci/yaml/script/)
- [Require a successful pipeline for merge](https://docs.gitlab.com/user/project/merge_requests/auto_merge/#require-a-successful-pipeline-for-merge)
- [Git tags](https://docs.gitlab.com/user/project/repository/tags/)
- [Semantic Versioning](https://semver.org/)

#### Secret detection

- [Secret detection](https://docs.gitlab.com/user/application_security/secret_detection/)
- [Pipeline secret detection](https://docs.gitlab.com/user/application_security/secret_detection/pipeline/)
- [Customize pipeline secret detection](https://docs.gitlab.com/user/application_security/secret_detection/pipeline/configure/)
- [Tutorial: pipeline secret detection](https://docs.gitlab.com/user/application_security/secret_detection/pipeline/tutorial/)
- [Security configuration](https://docs.gitlab.com/user/application_security/detect/security_configuration/)
- [Source of Jobs/Secret-Detection.gitlab-ci.yml](https://gitlab.com/gitlab-org/gitlab/-/blob/master/lib/gitlab/ci/templates/Jobs/Secret-Detection.gitlab-ci.yml)
- [Detected secrets](https://docs.gitlab.com/user/application_security/secret_detection/detected_secrets/)
- [Security report schemas](https://gitlab.com/gitlab-org/security-products/security-report-schemas)
- [Gitleaks](https://github.com/gitleaks/gitleaks)
- [jq manual](https://jqlang.org/manual/)

#### Interview questions

- [CMD and ENTRYPOINT in the Dockerfile reference](https://docs.docker.com/reference/dockerfile/#understand-how-cmd-and-entrypoint-interact)
- [Docker blog: RUN, CMD, ENTRYPOINT](https://www.docker.com/blog/docker-best-practices-choosing-between-run-cmd-and-entrypoint/)
- [Mask a CI/CD variable](https://docs.gitlab.com/ci/variables/#mask-a-cicd-variable)
- [Protect a CI/CD variable](https://docs.gitlab.com/ci/variables/#protect-a-cicd-variable)
- [Protected branches](https://docs.gitlab.com/user/project/repository/branches/protected/)
- [Protected tags](https://docs.gitlab.com/user/project/protected_tags/)
- [GitLab token overview](https://docs.gitlab.com/security/tokens/)
- [Revert and undo changes](https://docs.gitlab.com/topics/git/undo/)
- [Repository size and removing files from history](https://docs.gitlab.com/user/project/repository/repository_size/)
- [GitHub: Removing sensitive data from a repository](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository)
- [OWASP Secrets Management](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html)
