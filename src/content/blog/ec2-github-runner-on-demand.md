---
title: "GitHub Actions on EC2: a runner that only exists while the job runs"
description: "A design for starting an EC2 runner, running 1 job and terminating it, from the source of ec2-github-runner. It covers OIDC, JIT runners, cleanup and cost."
publishDate: 2026-12-30T12:00:00Z
tags: ["AWS", "GitHub Actions", "CI/CD", "EC2"]
draft: false
---

My runner from [lab 1](/blog/gitlab-runner-homelab-lab-01/) stays on all day, even when it has no
jobs. That's fine on a VM at home, but on EC2 I would pay for every idle hour. In this design, the
EC2 instance is created when a workflow starts, runs 1 job, and is terminated when the job ends.

It uses [`machulav/ec2-github-runner`](https://github.com/machulav/ec2-github-runner). This
action is for GitHub Actions, so it doesn't plug into the GitLab pipeline from my labs.

This post is a design, based on the source code of version 2.6.1 and the official docs. I did it
with Claude, which read the source, checked the docs and wrote the first draft of this post.

## The setup

The workflow has 3 jobs. The first and the last run on GitHub's machines, and only the middle
one runs on EC2.

<div class="large">

![Diagram: start-runner gets temporary keys from AWS STS and calls the EC2 API, which boots an instance in a VPC with no inbound ports. The instance connects out to GitHub for a job, and stop-runner terminates it](./images/ec2-runner-overview.webp)

</div>

Each part has one job:

- **`start-runner`** creates the instance and waits until its runner is online.
- **`build`** does the real work, on that instance.
- **`stop-runner`** terminates the instance, even if the build failed.
- **OIDC** gives the workflow temporary AWS keys, so there's no access key to store in GitHub.

This is how it compares to lab 1:

| | Lab 1 | This design |
|---|---|---|
| CI | GitLab | GitHub Actions |
| Machine | 1 VM that is always on | A new EC2 instance for each run |
| Left over from the last job | Images and cache on the VM | Nothing |
| Waiting for the machine | None | Boot, install and register, every time |
| If I forget about it | It sits there | It costs money |

One thing is the same. The runner
[connects out to GitHub](https://docs.github.com/en/actions/reference/runners/self-hosted-runners)
over port 443 and asks for work, so the security group needs no inbound rule.

## How to build it

### 1. Let GitHub into AWS without an access key

The README uses an IAM user with access keys saved in GitHub secrets. I would use
[OIDC](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws)
instead. GitHub signs a token that says which repository and branch is running, and AWS trades
it for temporary keys.

In IAM, add `https://token.actions.githubusercontent.com` as an identity provider with the
audience `sts.amazonaws.com`. Then create a role that only trusts `main` in one repository:

```json
"Condition": {
  "StringEquals": {
    "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
    "token.actions.githubusercontent.com:sub": "repo:OWNER/REPO:ref:refs/heads/main"
  }
}
```

Older tutorials miss one change here. Repositories created after July 15, 2026
[have IDs in `sub`](https://docs.github.com/en/actions/reference/security/oidc#immutable-subject-claims),
like `repo:OWNER@123456/REPO@456789:ref:refs/heads/main`. The old format won't match them.

### 2. Give the role only what it needs

The policy in the README allows `TerminateInstances` on `*`. That means a CI job could terminate
any instance in the account. This version can only terminate instances with the right tag:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "ec2:RunInstances",
        "ec2:DescribeInstances",
        "ec2:DescribeInstanceStatus"
      ],
      "Resource": "*"
    },
    {
      "Effect": "Allow",
      "Action": "ec2:TerminateInstances",
      "Resource": "arn:aws:ec2:us-east-1:111122223333:instance/*",
      "Condition": {
        "StringEquals": { "aws:ResourceTag/purpose": "github-runner" }
      }
    },
    {
      "Effect": "Allow",
      "Action": "ec2:CreateTags",
      "Resource": "arn:aws:ec2:us-east-1:111122223333:*/*",
      "Condition": {
        "StringEquals": { "ec2:CreateAction": "RunInstances" }
      }
    }
  ]
}
```

The last statement only allows adding tags while an instance is being created. Without that
condition, CI could put the tag on any instance and then terminate it. Both conditions come from the
[AWS example policies](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ExamplePolicies_EC2.html).

`RunInstances` is still wide open here. Limiting it to one subnet, security group and
instance type is the next step.

### 3. Create the GitHub token

The action also has to register a runner in the repository, and the workflow needs a personal
access token for that. The README asks for a classic token with the `repo` scope. According to the
[GitHub docs](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens),
a fine-grained token with `Administration: write` on that one repository covers the same API calls.

That's still a powerful token, so the workflow pins both actions to a commit SHA. A tag like
`v2` can be moved to different code later. A SHA can't.

### 4. Write the workflow

```yaml
name: build-on-ec2

on:
  workflow_dispatch:
  push:
    branches: [main]

jobs:
  start-runner:
    runs-on: ubuntu-latest
    permissions:
      id-token: write
    outputs:
      label: ${{ steps.ec2.outputs.label }}
      instance-id: ${{ steps.ec2.outputs.ec2-instance-id }}
    steps:
      - uses: aws-actions/configure-aws-credentials@789683517d297d8e6dae7a179e3ab5483a61a739 # v6.3.3
        with:
          role-to-assume: ${{ vars.AWS_ROLE_ARN }}
          aws-region: us-east-1
      - id: ec2
        uses: machulav/ec2-github-runner@343a1b2ae682e681c3cec9a235d882da17ff04ef # v2.6.1
        with:
          mode: start
          github-token: ${{ secrets.RUNNER_ADMIN_TOKEN }}
          ec2-image-id: ${{ vars.EC2_AMI_ID }} # Amazon Linux 2023, x86_64
          ec2-instance-type: t3.medium
          subnet-id: ${{ vars.EC2_SUBNET_ID }}
          security-group-id: ${{ vars.EC2_SECURITY_GROUP_ID }}
          use-jit: true
          packages: '["docker", "git", "libicu"]'
          pre-runner-script: |
            systemctl enable --now docker
          metadata-options: '{"HttpTokens": "required"}'
          aws-resource-tags: '[{"Key": "purpose", "Value": "github-runner"}]'

  build:
    needs: start-runner
    runs-on: ${{ needs.start-runner.outputs.label }}
    timeout-minutes: 30
    steps:
      - run: docker run --rm alpine:3.22 uname -a

  stop-runner:
    needs: [start-runner, build]
    if: ${{ always() && needs.start-runner.outputs.instance-id != '' }}
    runs-on: ubuntu-latest
    permissions:
      id-token: write
    steps:
      - uses: aws-actions/configure-aws-credentials@789683517d297d8e6dae7a179e3ab5483a61a739 # v6.3.3
        with:
          role-to-assume: ${{ vars.AWS_ROLE_ARN }}
          aws-region: us-east-1
      - uses: machulav/ec2-github-runner@343a1b2ae682e681c3cec9a235d882da17ff04ef # v2.6.1
        with:
          mode: stop
          github-token: ${{ secrets.RUNNER_ADMIN_TOKEN }}
          use-jit: true
          label: ${{ needs.start-runner.outputs.label }}
          ec2-instance-id: ${{ needs.start-runner.outputs.instance-id }}
```

There's no `market-type` in it, and that's what makes it on-demand. The only value the action
accepts there is `spot`.

The label is how the build finds its machine. The action makes up 5 random characters, gives
them to the runner, and passes them to `runs-on`.

This workflow must not run for pull requests from forks. GitHub says self-hosted runners should
[almost never be used for public repositories](https://docs.github.com/en/actions/reference/security/secure-use),
because anybody can open a pull request and run their code on the machine.

## What happens when it starts

<div class="large">

![Diagram: the GitHub-hosted runner gets a JIT config, calls RunInstances, sets the outputs and waits. The EC2 instance installs packages, runs the pre-runner script, downloads the runner and starts it, which makes it online](./images/ec2-runner-start.webp)

</div>

The action never opens an SSH connection. It puts a script in the instance's
[user data](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/user-data.html), and
cloud-init runs it on the first boot.

Then it waits 30 seconds and asks GitHub every 10 seconds if the runner is online. After
5 more minutes, it gives up. All 3 numbers are inputs, so a slow boot can get more time.

**JIT** means just-in-time. A normal runner registers with a token and can take many jobs. A JIT
runner takes at most 1 job, then GitHub removes it. With `use-jit`, this workflow can only have
1 job on EC2. A second job with the same label would have no runner to pick it up.

## What can go wrong

The worst failure here isn't a red job. It's an instance that nobody terminates.

<div class="large">

![Diagram: if start-runner has no instance ID, there is nothing to clean up. If it has one, stop-runner terminates the instance whether the build passes, fails or is skipped. If stop-runner itself fails, the instance keeps running and needs a sweep by tag](./images/ec2-runner-cleanup.webp)

</div>

This is what the source says should happen:

| What breaks | What should happen |
|---|---|
| The AMI ID is wrong | `RunInstances` fails, there's no instance ID, and `stop-runner` is skipped |
| The instance boots, but the runner never comes online | `start-runner` fails after the timeout, `build` is skipped, and `stop-runner` terminates the instance |
| The build fails | `stop-runner` still runs, because of `always()` |
| `stop-runner` fails | The instance keeps running until somebody notices |

The second row works because of the order in the code. The action sets the instance ID as an
output **before** it waits for the runner. The GitHub docs don't say if a failed job keeps its
outputs, but the [runner's source](https://github.com/actions/runner/blob/main/src/Runner.Worker/JobExtension.cs)
evaluates them without checking whether the job passed. This is the first case to test.

Nothing in the workflow covers the last row. It needs something outside, like a scheduled job
that terminates old instances with the tag `purpose=github-runner`, and an AWS budget alert.

### Other details from the source

- **A failing `pre-runner-script` looks like a timeout.** The setup script uses `set -e`, so it
  stops at the first error and the runner never starts. The log is on the instance, in
  `/tmp/runner-setup.log`.
- **The README and the code disagree.** The README says the script runs as a `#cloud-boothook`.
  In 2.6.1, the code writes a `#cloud-config` with `runcmd`.
- **The job runs as root** unless you set `run-runner-as-user`.
- **`stop` uses the region from `AWS_REGION`.** If you let `start` try several regions, pass its
  `region` output to `stop-runner`, or it will look for the instance in the wrong place.
- **User data isn't a safe place for secrets.** AWS says
  [anyone with access to the instance can read it](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-instance-metadata.html).
  The JIT config is in there, so don't add a password to `pre-runner-script`.

## How much it costs

I used the prices on the AWS pages for `us-east-1` in December 2026. A `t3.medium` is
[$0.0418 per hour](https://aws.amazon.com/ec2/instance-types/t3/), and a public IPv4 address is
[$0.005 per hour](https://aws.amazon.com/vpc/pricing/). Together that's $0.0468 per hour,
without the disk and data transfer.

| How long it's on | Cost |
|---|---|
| 10 minutes | about $0.008 |
| 1 day | about $1.12 |
| 30 days | about $33.70 |

EC2 bills [per second, with a minimum of 60 seconds](https://aws.amazon.com/ec2/pricing/on-demand/).
T3 instances can also charge extra if a job keeps the CPU busy for a long time, because they start
in Unlimited mode by default.

`start-runner` and `stop-runner` aren't free in a private repository. GitHub
[rounds each job up to a whole minute](https://docs.github.com/en/billing/reference/actions-runner-pricing),
and a standard Linux runner is $0.006 per minute. So these 2 jobs cost at least $0.012, which is
already more than 10 minutes of EC2.

For short jobs, the GitHub-hosted runner is the better choice. EC2 makes sense when a job is
long, needs a bigger machine, or has to reach something private in a VPC.

## Interview questions

### 1. Why does the runner need no inbound port?

The runner opens the connection to GitHub, asks for a job and sends the results back the same way.
GitHub never connects to the instance.

### 2. Why use OIDC when access keys also work?

An access key works until somebody deletes it, from anywhere. OIDC gives the job temporary keys,
and the role checks which repository and branch is asking. There's nothing long-lived to steal
from the GitHub secrets.

### 3. Why isn't `always()` enough to guarantee cleanup?

It only guarantees that GitHub tries to run the job. The job can still fail, because of a wrong
IAM policy or an API error. Cleanup that matters needs a second check outside the workflow.

### 4. How is on-demand different from spot?

On-demand has a fixed price, and AWS doesn't take the instance back in the middle of a job. Spot is cheaper, but AWS
can interrupt it. A test that can be run again is fine on spot. A database migration isn't.

### 5. How would you do this in GitLab?

GitLab Runner has this built in, with the
[Docker Autoscaler executor](https://docs.gitlab.com/runner/executors/docker_autoscaler/). A
runner manager stays on and creates EC2 instances through an Auto Scaling group. The pipeline
doesn't need a start job or a stop job.

## Before you run it

Set a budget alert first. Then test the timeout case before the happy path, because that's the
one that can leave an instance running.

## References

#### The action

- [machulav/ec2-github-runner](https://github.com/machulav/ec2-github-runner)
- [Source of v2.6.1](https://github.com/machulav/ec2-github-runner/tree/v2.6.1/src)
- [aws-actions/configure-aws-credentials](https://github.com/aws-actions/configure-aws-credentials)

#### GitHub

- [Self-hosted runners reference](https://docs.github.com/en/actions/reference/runners/self-hosted-runners)
- [REST API for self-hosted runners](https://docs.github.com/en/rest/actions/self-hosted-runners)
- [Fine-grained token permissions](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens)
- [Secure use reference](https://docs.github.com/en/actions/reference/security/secure-use)
- [OIDC in AWS](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws)
- [OIDC reference](https://docs.github.com/en/actions/reference/security/oidc)
- [Expressions and `always()`](https://docs.github.com/en/actions/reference/workflows-and-actions/expressions)
- [Actions runner pricing](https://docs.github.com/en/billing/reference/actions-runner-pricing)

#### AWS

- [EC2 user data](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/user-data.html)
- [EC2 instance metadata](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-instance-metadata.html)
- [Example IAM policies for EC2](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ExamplePolicies_EC2.html)
- [Terminate EC2 instances](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/terminating-instances.html)
- [AMI IDs in Parameter Store](https://docs.aws.amazon.com/systems-manager/latest/userguide/parameter-store-public-parameters-ami.html)
- [EC2 On-Demand pricing](https://aws.amazon.com/ec2/pricing/on-demand/)
- [T3 instances](https://aws.amazon.com/ec2/instance-types/t3/)
- [VPC pricing](https://aws.amazon.com/vpc/pricing/)

#### GitLab

- [Docker Autoscaler executor](https://docs.gitlab.com/runner/executors/docker_autoscaler/)
