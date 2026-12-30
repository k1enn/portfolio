---
title: "Helm and K3s: from never writing a chart to a production deploy button"
description: "Merging into main now deploys staging, and production waits for a button. I wrote my first Helm chart, then broke staging on purpose to see what Helm would do."
publishDate: 2026-12-30T10:00:00Z
tags: ["Homelab", "GitLab", "CI/CD", "Kubernetes", "Helm"]
draft: false
---

At the end of [lab 3](/blog/gitlab-docker-registry-homelab-lab-03/), my pipeline could build
an image and push it to the GitLab registry, but I still deployed by hand. Lab 4 covers that
last part. When I merge into `main`, staging deploys itself, and production waits for
somebody to press a button.

When I started, I had never written a Helm chart or a Bash script, and I read the docs
without understanding any of them. This post is about what I did, where I got it wrong, and
which interview questions I can answer now.

I did this lab with Claude. It wrote `bootstrap.sh`, the sample CI job and the first draft of
this post. I wrote the chart templates myself by following examples, and fixed them when they
were wrong.

## The final setup

When I first read the lab, I thought I needed 2 K3s clusters, one for staging and one for
production. It only takes one K3s on one VM, split into 2 namespaces.

<div class="large">

![Diagram: the runner VM pushes images to the GitLab registry and sends Helm commands to the GitLab agent server. The agent in the K3s VM connects out to GitLab and deploys to the staging and production namespaces](./images/gitlab-helm-k3s-overview.webp)

</div>


Each part has one job:

- **GitLab CI** decides when to deploy.
- **Helm** handles what to deploy, and which version.
- **GitLab Agent** is how CI gets into the cluster, without opening port `6443` to the Internet.
- **K3s** runs the app.

## What I did

### 1. Create the VM and install K3s

I cloned the VM from a template on Proxmox. The template was on another node and I have no
shared storage, so I couldn't clone it straight across. I had to make a backup and restore it
on the other node.

I also read about the 2 kinds of clone here. A linked clone only stores what changed, and it
still needs the original template. A full clone is an independent copy.

After I installed K3s, `kubectl` said `permission denied`, because only root can read the
default kubeconfig. I didn't want to set it to `644` and let every user on the machine read
it. I pointed the `KUBECONFIG` variable at a kubeconfig that my user can read, and put that in
my shell config so it's still there the next time I log in.

### 2. Prepare the namespaces with `bootstrap.sh`

This script runs before Helm, once per environment. It creates the namespace, the `regcred`
secret for pulling images, a secret with the `DATABASE_URL`, and a Postgres with 1 GB of
storage.

Postgres and the secrets stay out of the chart for 2 reasons. Passwords must not be in Git or
in a values file, and deploying or rolling back the app shouldn't touch the database.

The script has to survive being run again. I understood why when I typed this myself:

```bash
kubectl create namespace thu-nghiem    # the 2nd time, it says AlreadyExists

kubectl create namespace thu-nghiem --dry-run=client -o yaml | kubectl apply -f -
# run it as many times as you like
```

`create` means "create this". `apply` means "make it look like this", so if it already does,
nothing happens.

### 3. Write the Helm chart

The docs didn't teach me Helm. A chart called `hello` did, and it had a single ConfigMap in
it. The main idea is that **Helm fills in the blanks**:

```yaml
# values.yaml
replicas: 1

# values-production.yaml
replicas: 2

# templates/deployment.yaml
replicas: {{ .Values.replicas }}
```

A file passed with `-f` only overrides the values it mentions. Everything else comes from
`values.yaml`. That's how staging and production share the same templates.

The real chart has 4 pieces:

| File | What it does |
|---|---|
| Deployment | Keeps the right number of pods, and sets the image, env, probes and resources |
| Service | A fixed address that finds pods by label |
| Ingress | Which hostname goes to which Service |
| ConfigMap | Configuration that isn't secret |

### 4. Connect the cluster to GitLab

GitLab Agent is a pod in K3s that connects out to GitLab. The CI job goes through it by
setting `--kube-context`:

```bash
helm upgrade --install test-orchestrator deploy/chart \
  --kube-context "$CI_PROJECT_PATH:homelab" \
  -n staging -f deploy/values-staging.yaml \
  --set image.tag=$CI_COMMIT_SHA \
  --rollback-on-failure --timeout 3m
```

There's a security problem here. My agent runs as `cluster-admin`, which is the default in its
chart. That role can read every secret and delete anything in the cluster, and CI only needs to
deploy to 2 namespaces. If somebody steals my GitLab account, or gets a bad job into my
pipeline, they control the whole cluster.

I haven't fixed it yet. I'll do it in the next lab, by turning off `rbac.create` and giving the
agent the `edit` role in `staging` and `production` only.

### 5. Add the deploys to the pipeline

- `chart-lint` runs in merge requests and checks the chart with both values files.
- `deploy-staging` runs by itself after a merge into `main`.
- `deploy-production` has `when: manual` and `needs: [deploy-staging]`, so I can only press
  the button after staging has deployed successfully.

This is the merge request pipeline. `chart-lint` is there, and the deploy jobs aren't, because
they only run on `main`:

![GitLab pipeline page for a merge request: 8 jobs in 3 stages, with chart-lint next to lint in the first stage, and no deploy jobs](./images/gitlab-helm-chart-lint-pipeline.webp)

Both deploy jobs are in the same pipeline, so they use the same commit SHA. Production runs
the exact image that ran on staging, with no second build.

### 6. Break it on purpose

Everything worked, but that didn't tell me if it could handle a failure. So the last step was
to break staging.

| What I did | What happened |
|---|---|
| Deployed an image tag that doesn't exist | The new pod got `ErrImagePull` and the old pod kept serving. After 3 minutes, Helm rolled back |
| Did the same thing through the CI job | The job went red, and Helm rolled back again |
| Scaled Postgres to 0 | The app went to `0/1`, but `RESTARTS` stayed at 0. When Postgres came back, the app returned to `1/1` |
| Deleted the Postgres pod | A new pod came up, and I could still read the old data |

This is the release history after the first one:

```text
REVISION  STATUS      DESCRIPTION
1         superseded  Install complete
2         superseded  Upgrade complete
3         failed      Upgrade "test-orchestrator" failed: ...not ready...
4         deployed    Rollback to 2
```

I used to think a rollback goes back to revision 2. Helm actually creates a new revision 4
with the contents of revision 2.

## The mistakes I made

**My editor broke the templates.** Helm said `yaml: invalid map key`, but what I had written
was correct. My editor formats files when I save, and it had split `{{` into `{ {`. This got
me twice, once in the exercise and once in the real chart. I joined the braces again and added
the templates folder to `.prettierignore`.

**Wrong indentation.** I put `env` inside `ports`, and `resources` inside `image`. In YAML,
the indentation decides what belongs to what.

**I typed `/healthy` instead of `/health`.** `helm lint` was fine with it. If I had deployed
that, the liveness probe would have received a `404` and K3s would have kept restarting the app.

**The wrong Secret name.** `helm lint` missed this one too, because Helm doesn't know what's
in the cluster. A clean lint only means the chart renders.

**The production job still pointed at staging.** I copied the staging job and forgot to change
5 places. If I had merged it, the production button would have deployed staging again.

**I split one rule into 2.** Every `-` under `rules` starts a new rule, and GitLab uses the
first one that matches:

```yaml
rules:
  - if: $CI_COMMIT_BRANCH == "main"
    when: manual      # no "-" on this line
```

## What I learned

- **Liveness asks "is the app alive?", and readiness asks "can it serve requests yet?"** This
  took me the longest to understand. Liveness should only check things that a restart can fix.
- **A startup probe is for apps that start slowly.** The other 2 probes don't run until it
  passes. This lab doesn't need one, I just read about it.
- **The pod can go and the data stays**, because the data is in a PersistentVolume. The pod
  asks for storage through a PVC, and K3s comes with `local-path`, which creates the volume.
- **Kubernetes Secrets aren't safe on their own.** By default they aren't encrypted in the
  datastore, and anybody who can create a pod in a namespace has a way to read its secrets.
- **Start with the smallest thing that runs.** The `hello` chart has 3 files, and it taught me
  faster than a whole page of docs. The docs were easy once I came back to them afterwards.
- **Guess the result before running the command.** A wrong guess shows me right away what I've
  misunderstood.

## Interview questions

### 1. How is liveness different from readiness, and why shouldn't liveness check the database?

If liveness fails several times in a row, 3 by default, the container is restarted. If readiness
fails, the pod stops receiving traffic, but it isn't restarted. If liveness checked the database, a dead database would send
every app pod into `CrashLoopBackOff`, and restarting the app can't fix a database.

<div class="large">

![Diagram: the kubelet checks liveness on /health and restarts the container if it fails. It checks readiness on /ready, which also checks Postgres, and stops sending traffic if it fails](./images/gitlab-helm-k3s-probes.webp)

</div>

### 2. What state is the release in if `helm upgrade` fails halfway?

It's marked as `failed`. With `--rollback-on-failure`, Helm creates a new revision from the
last successful one. Without it, the cluster may be half old and half new, and somebody has to
fix it or roll back by hand.

### 3. How is push deployment different from GitOps, and which one is this lab?

In push deployment, the pipeline runs the deploy command against the cluster. In GitOps, a
controller inside the cluster, like Argo CD or Flux, watches Git and keeps the cluster in sync
with it. This lab is push, even though it goes through the agent.

### 4. What's the difference between a request and a limit, and what happens over the limit?

At first I thought "request" meant a request from a user. It's the CPU and memory set aside for
the container, and the scheduler uses it to pick a node with enough room. The limit is the
maximum. At the CPU limit, the container is throttled and runs slower. Over the memory limit,
the kernel [may kill it](https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/#requests-and-limits),
but not always right away. Then it shows up as `OOMKilled` and gets restarted.

### 5. What does a request go through between `curl` and the container?

![Diagram: curl gets the VM IP from /etc/hosts and reaches Traefik on port 80. Traefik uses the Ingress rules to pick the Service, which sends the request to a ready pod on port 8000](./images/gitlab-helm-k3s-request-path.webp)

`/etc/hosts` only turns the hostname into the VM's IP. Traefik receives the request on port 80,
matches the hostname to an Ingress rule, and sends it to a ready pod behind the Service, on
port 8000. The Ingress is a set of rules for Traefik to read. It isn't a separate program.

## What's left

The agent is still `cluster-admin`, and I'll cut it down to the 2 namespaces in the next lab.
That lab is also an incident drill. This system will get broken, and I have to find out why.

## References

#### K3s

- [Quick start](https://docs.k3s.io/quick-start)
- [Cluster access](https://docs.k3s.io/cluster-access)
- [Networking services](https://docs.k3s.io/networking/networking-services)
- [Volumes and storage](https://docs.k3s.io/storage)

#### Kubernetes

- [Secrets](https://kubernetes.io/docs/concepts/configuration/secret/)
- [ConfigMaps](https://kubernetes.io/docs/concepts/configuration/configmap/)
- [StatefulSets](https://kubernetes.io/docs/concepts/workloads/controllers/statefulset/)
- [Deployments](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/)
- [Service](https://kubernetes.io/docs/concepts/services-networking/service/)
- [Ingress](https://kubernetes.io/docs/concepts/services-networking/ingress/)
- [Persistent Volumes](https://kubernetes.io/docs/concepts/storage/persistent-volumes/)
- [Liveness, readiness and startup probes](https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/)
- [Requests and limits](https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/)
- [Pull an image from a private registry](https://kubernetes.io/docs/tasks/configure-pod-container/pull-image-private-registry/)
- [RBAC](https://kubernetes.io/docs/reference/access-authn-authz/rbac/)

#### Helm

- [Chart template guide](https://helm.sh/docs/chart_template_guide/getting_started/)
- [Chart best practices](https://helm.sh/docs/chart_best_practices/)
- [helm upgrade](https://helm.sh/docs/helm/helm_upgrade/)
- [helm history](https://helm.sh/docs/helm/helm_history/)

#### GitLab

- [GitLab Agent for Kubernetes](https://docs.gitlab.com/user/clusters/agent/)
- [Using the agent in CI/CD](https://docs.gitlab.com/user/clusters/agent/ci_cd_workflow/)
- [Deploy tokens](https://docs.gitlab.com/user/project/deploy_tokens/)
- [Environments](https://docs.gitlab.com/ci/environments/)
- [Job rules](https://docs.gitlab.com/ci/jobs/job_rules/)

#### GitOps

- [OpenGitOps](https://opengitops.dev/)
