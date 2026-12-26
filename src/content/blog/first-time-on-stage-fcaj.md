---
title: "First time speaker at AWS Community Day: bugs and no sleep"
description: "My first talk at AWS Community Day 2026: moving our URL shortener from Railway to AWS, Route 53 name servers that didn't match, and 2 nights without sleep."
publishDate: 2026-06-08
updatedDate: 2026-12-26
tags: ["AWS", "FCAJ"]
draft: false
---

> **In short:** I got a sudden invite to speak at AWS Community Day, and moved our whole URL shortener from Railway to native AWS for it. Mismatched Route 53 name servers and a broken short link cost me 2 sleepless nights before the rehearsal. The talk itself went smoothly.

## The invite came out of nowhere

It all started when Danh Hoang Hieu Nghi suddenly invited me to speak at the event. I had never been a speaker there before.

To be honest, I was really stressed out. I had a huge workload at my company, including 4 to 5 pull requests to double check and resolve conflicts for, and now a presentation to prepare.

<div class="large">

![Me on stage at AWS Community Day, explaining the architecture overview slide while my co-speaker stands at the podium](./images/me-on-stage.jpg)

</div>

## Moving the project from Railway to AWS

My co-speaker, Minh Thọ, is still a freshman, so moving the whole project from Railway to native AWS was a massive challenge for him. Once I understood where he was struggling, I stepped in for the heavy lifting and refactored our entire URL shortener to use native AWS.

The system architecture fundamentals I learned in college really saved me here. The bugs still found me.

### Route 53 name servers didn't match Terraform

I spent over 2 hours just trying to configure the domain in Amazon Route 53. The name servers (NS) from my `terraform apply` didn't match what was in the AWS Console somehow.

If you are stuck on the same thing, here is what the AWS docs say:

* Every new hosted zone gets its own set of 4 name servers. [Delete a zone and create it again, and the new set typically matches none of the old ones](https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/domain-replace-hosted-zone.html).
* You can have [more than 1 hosted zone with the same name](https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/troubleshooting-new-dns-settings-not-in-effect.html). Only the one whose name servers are on the domain registration answers for the domain.
* If you change the name servers on the registration, it can take up to 2 days to take effect. Don't do it the night before a demo =))))

### The short link only showed the ID

Then, right at the last minute, the frontend stopped showing the actual link. It only showed the shortened ID.

```js
const qrCode = computed(() => useQRCode(url));
const { copy } = useClipboard();
const { $toast } = useNuxtApp();

function copyUrl() {
	copy(url); // But this part working with full aws.fugiat.store/{id}
	$toast.success("Copied");
}
```

The copy button was fine. The link on the page was not: it opened only the `id` in a new tab.

```vue
<NuxtLink
	:to="url"
	class="text-fg text-lg font-mono font-bold underline-link"
	target="_blank"
	>{{ url }}<i class="i-tabler-external-link align-top"></i
></NuxtLink>
```

[`NuxtLink`](https://nuxt.com/docs/4.x/api/components/nuxt-link) treats a value without `https://` as a route inside your own app, so a bare ID opens as a page path, not as the full short link. I ended up hardcoding the base domain just to get things done.

```js
const shortLink = computed(() => `https://aws.fugiat.store/${url.split("/").pop()}`);

const qrCode = computed(() => useQRCode(shortLink.value));
const { copy } = useClipboard();
const { $toast } = useNuxtApp();

function copyUrl() {
	copy(shortLink.value);
	$toast.success("Copied");
}
// ======================================================
<NuxtLink
	:to="shortLink"
	class="text-fg text-lg font-mono font-bold underline-link"
	target="_blank"
	>{{ shortLink }}<i class="i-tabler-external-link align-top"></i
></NuxtLink>
```

You ask me **why** `url` held only the ID there? **I don't know.** But following YAGNI, this is pretty decent, so I left it.

Battling those bugs took me 2 completely sleepless nights to get everything done for the rehearsal.

## On stage

Everything went smoothly! Presenting alongside Minh Thọ was incredibly rewarding. We shared the very first steps of our First Cloud AI Journey (FCAJ) and how to tackle the challenges of building a scalable project.

![The FCAJ core team in front of the "It's Still Day 1" wall at the AWS office](./images/core-team-pic.jpg)

## What I learned from the other speakers

Being in the audience was just as valuable as speaking.

* [**Danh Hoang Hieu Nghi**](https://www.linkedin.com/in/hieunghi/) shared a very personal journey, but also a familiar path for many young builders who are trying to turn curiosity into real career opportunities.
* [**Nguyen Minh Tho**](https://www.linkedin.com/in/imtobynguyen/): I admire his hard work and humbleness.
* [**Dat Pham**](https://www.linkedin.com/in/victorpham-log/) gave an insightful breakdown of Data Analytics and solving real business problems.
* [**Cường Nguyễn**](https://www.linkedin.com/in/nmc041998/) shared a deep dive into CV prep and made me realize how critical "company culture" is when aiming for multinational companies.
* [**Trong Truong**](https://www.linkedin.com/in/tht2509/) gave a great, hilarious and practical look into what DevOps Engineers actually do day to day.

My utmost respect and thanks to all the speakers for sharing their knowledge, and to the organizers for providing this platform. Thank you for welcoming a newcomer like me.

![Big group photo of everyone at AWS Community Day in the AWS office](./images/everyone-pic.jpg)

This was just the beginning of our FCAJ, and I was so excited to keep building, learning and sharing with this community. In November I was back on stage at [AWS Student Community Day 2026](/blog/aws-students-community-day-2026/).
