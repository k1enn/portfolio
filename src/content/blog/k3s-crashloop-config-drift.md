---
title: "The pod was crashing, but users never noticed"
description: "A script broke my K3s staging at random and hid what it did. I traced a CrashLoopBackOff to a missing DATABASE_URL and config drift, then fixed it from Git."
publishDate: 2027-01-01T05:00:00Z
tags: ["Homelab", "GitLab", "Kubernetes", "Helm"]
draft: false
---

In my last lab I deployed a small app to K3s with Helm and GitLab CI. In this one, I break it on purpose and find out why.

A script picks one of several failures at random and hides its output. I only know that something on `staging` is now wrong. The rule is simple: I can't delete a pod, restart anything or roll back until I have a line of output that proves the cause.

This post covers the first incident. I was still new to Kubernetes, so I also wrote down what I misread. I worked through it with Claude, which explained concepts, suggested commands and drafted this post from my screen recording.

## Before breaking anything

I saved the healthy state first, so I would have something to compare against:

```bash
kubectl -n staging get deploy,rs,pods,svc,endpointslices -o wide | tee ~/healthy.txt
```

There was one app pod, `1/1`, with no restarts. `/ready` returned `200`.

At 04:55:07 UTC, I ran the script.

## Step 1: Are users affected?

I checked this first because it decides how urgent everything else is.

```
$ curl -i -H 'Host: staging.orchestrator.lab' http://localhost/ready
HTTP/1.1 200 OK

{"status":"ready"}
```

The app still answered. Something was broken, but there was no outage.

## Step 2: What changed?

```
NAME                                READY   STATUS    RESTARTS     AGE
postgres-0                          1/1     Running   0            2d23h
test-orchestrator-7ff4f7c79-6grh4   1/1     Running   0            2d5h
test-orchestrator-9c4675bf4-z888s   0/1     Error     1 (6s ago)   23s
```

There was a second app pod, 23 seconds old, and it had already crashed once.

The two pods had different hashes in their names, `7ff4f7c79` and `9c4675bf4`, so they came from different ReplicaSets. A Deployment creates a new ReplicaSet when its pod template changes. Both ReplicaSets used the same image, so the code was the same. **The difference had to be in the configuration.**

This also explained the `200`. During a rolling update, Kubernetes kept the old pod because the new one never became ready.

![Diagram: the Service sends user traffic to the ready pod from the old ReplicaSet 7ff4f7c79. The same Deployment also owns the new ReplicaSet 9c4675bf4, whose pod is crashing, not ready and gets no traffic](./images/k3s-crash-rollout.webp)

## Step 3: What can I rule out?

The events looked scary, with several warnings at once:

```
Normal    Scheduled   Successfully assigned staging/test-orchestrator-9c4675bf4-z888s to k3s
Normal    Pulled      Container image "..." already present on machine
Normal    Started     Container started
Warning   Unhealthy   Readiness probe failed: ... connect: connection refused
Warning   Unhealthy   Liveness probe failed: ... connect: connection refused
Warning   BackOff     Back-off restarting failed container
```

Reading them in order removed most of the possibilities:

| Possible cause | Evidence | Verdict |
|---|---|---|
| No room on the node | `Scheduled` | Ruled out |
| Image can't be pulled | `Pulled` | Ruled out |
| Container can't start | `Started` | Ruled out |
| Probe is misconfigured | `connection refused`, and the container had exited | Probably a side effect |

I first took `BackOff` for the problem itself. It isn't. It means the container keeps failing, so Kubernetes waits longer before each restart. It told me that the container was dying, but not why.

So the question became: **the container starts, then why does it exit?**

## Step 4: Ask the app

```
$ kubectl -n staging logs test-orchestrator-9c4675bf4-z888s --previous
DATABASE_URL is not set
```

`--previous` shows the log of the container that ran before the last restart. Here, the current log said the same thing.

`describe pod` supported it from the Kubernetes side:

```
Last State:     Terminated
  Reason:       Error
  Exit Code:    1
Environment:
  PGAPPNAME:  <set to the key 'PGAPPNAME' of config map 'test-orchestrator'>
```

- The reason was `Error` with exit code `1`, not `OOMKilled`. The app had quit by itself.
- `DATABASE_URL` was missing from `Environment`.

I misread this part too. I thought `PGAPPNAME` was also unset, because it was the only variable on the screen. The line actually says where its value comes from, so it was fine. The problem was the variable that wasn't there.

It had taken about 6 minutes to get here.

## Step 5: Where did the variable go?

"`DATABASE_URL` is missing" explains the crash, but not how it went missing. If the chart in Git was wrong, redeploying would only bring the bug back.

So I compared what Helm had deployed with what was running:

```bash
helm -n staging get manifest test-orchestrator
kubectl -n staging describe deploy test-orchestrator
```

The Helm manifest had it:

```yaml
env:
  - name: DATABASE_URL
    valueFrom:
      secretKeyRef:
        name: test-orchestrator-db
        key: DATABASE_URL
```

The live Deployment didn't:

```
Environment:
  PGAPPNAME:   <set to the key 'PGAPPNAME' of config map 'test-orchestrator'>  Optional: false
```

The chart was right and the cluster was different, so the Deployment had been **changed directly in the cluster**, outside Helm and Git. This is called configuration drift.

<div class="large">

![Diagram: a manual change removes DATABASE_URL, the pod template changes, a new ReplicaSet and pod are created, the app exits with code 1, and the pod ends up in CrashLoopBackOff](./images/k3s-crash-drift.webp)

</div>

My first guess had this backwards: I thought the new ReplicaSet was what caused the problem. It was a result of the change.

## Step 6: Fix it from Git

I could have added the variable back by hand, but that would be one more manual change. Git already had the right configuration, so I retried the `deploy-staging` job on `main`. It ran `helm upgrade` with the same commit.

```
Normal   SuccessfulDelete    Deleted pod: test-orchestrator-9c4675bf4-z888s
Normal   ScalingReplicaSet   Scaled down replica set test-orchestrator-9c4675bf4 from 1 to 0
```

```
NAME                                READY   STATUS    RESTARTS   AGE
postgres-0                          1/1     Running   0          2d23h
test-orchestrator-7ff4f7c79-6grh4   1/1     Running   0          2d5h
```

The broken pod was gone. The healthy one was the same pod as before, still with no restarts. The restored template matched the old ReplicaSet, so Kubernetes didn't need to create a new one.

## Incident report

```text
Incident: New staging pod stuck in CrashLoopBackOff
Impact: No user impact observed. The old pod kept serving and /ready returned 200
Symptom: New pod 0/1 and restarting, with "connection refused" on both probes
Evidence: "DATABASE_URL is not set" (kubectl logs --previous), exit code 1
Root cause: DATABASE_URL was removed from the live Deployment outside Helm and Git
Fix: Retried deploy-staging on main to restore the configuration from Git
Prevention: Limit write access to the cluster and make changes only through the pipeline
Time to root cause: 10 minutes (6 to find the crash reason, 4 to find the drift)
```

The prevention is not in place yet. My kubeconfig on the VM can still change anything, and so can the GitLab Agent, which runs as `cluster-admin`.

## What I learned

- **Check the user first.** A crashing pod and an outage are two different things.
- **Healthy output matters too.** `Scheduled`, `Pulled` and `Started` ruled out three causes in a few seconds.
- **Ask what each warning is a result of.** Failed probes and `BackOff` both came from the container exiting.
- **Look for what's missing.** The important line in `describe` was the one that wasn't there.
- **Don't stop at the first answer.** The log explained the crash. Only the comparison explained how it happened, and that decided the fix.
- **Use commands you can remember.** I was given a long `jsonpath` command that I would never type during an incident. `get`, `describe` and `logs` were enough to find the crash reason.

My order for the next one:

<div class="large">

![Diagram: curl /ready, then get pods, describe, logs, compare Helm with live, and fix from Git](./images/k3s-crash-order.webp)

</div>

## References

- [Debug running pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-running-pod/)
- [Pod lifecycle](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/)
- [Deployments](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/)
- [helm get manifest](https://helm.sh/docs/helm/helm_get_manifest/)
