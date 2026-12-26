---
title: "AWS re:Invent 2026 Watch & Build Party: my Kiro challenge"
description: "My team of 3 had 90 minutes to build an online store with Kiro at the AWS re:Invent 2026 Watch & Build Party. The brief, the split, and what went wrong."
publishDate: 2026-12-05
updatedDate: 2026-12-26
tags: ["AWS", "FCAJ"]
draft: false
---

> **In short:** At the AWS re:Invent 2026 Watch & Build Party, teams got a brief, a fixed stack and 90 minutes to build a web shop with Kiro. Splitting the work by files let me run 4 agents in parallel without conflicts. My mistake was changing my mind about the UI too many times.

I did the Kiro Crew challenge with Dorothy Tran and Phat Le. Here is what we had to build, how we split it, and what I would do differently.

<div class="small">

![View over the Saigon River and the towers of Ho Chi Minh City on a hazy day](./images/image-6.png)

</div>

## The challenge: a web shop in 90 minutes

The client was Take Ownership, a shop that sells refurbished laptops, phones and tablets. We had to build its store with Kiro and the AgentWorks workflow. The shop has 2 parts:

* **Store**: a product grid with search and filters, a product page, a cart, and a checkout with no online payment.
* **Admin**: a product table where the owner adds and edits devices, and an order table.

There were also business rules to get right:

* Every device has a condition grade (A, B, C or Parts) and a battery percentage.
* Shipping is free from a 500.000 ₫ subtotal and costs 30.000 ₫ below that.
* A sold out device can't be bought, and placing an order lowers the stock.

### The stack every team had to use

* **Frontend**: React, TypeScript and Vite
* **Backend**: Python 3.12 with FastAPI, managed by uv
* **Data**: 1 SQLite file through SQLAlchemy Core, with no raw SQL
* **Tests**: Vitest, pytest, and 1 Playwright test that places a real order

On top of that, our frontend uses Tailwind, shadcn/ui, TanStack Query, React Hook Form, React Router and react-i18next.

## How 3 people split the work

At first I was a bit worried, because there was a lot to do and not much time. Once we split the work clearly, it got much lighter than I expected. Each of us owned 1 part, and when someone got stuck, we all jumped in.

* **Me**: the first version of the project, then the frontend. Home page, product page, cart, checkout and the first admin pages.
* **Thy and Phat**: the backend and database, the Docker setup, and extras like deleting products, changing an order's status, and order lookup by phone number.

<div class="small">

![Participants with laptops watching a duck race game on the projector at the Watch & Build Party](./images/image-5.png)

</div>

What I remember most is the feeling of being trusted. I took on a big part of the code, and Thy and Phat were always ready to cover the parts I couldn't get to in time. Some nights we fixed bugs until late, but seeing the product finally work made it worth it.

I also added 1 feature of my own: fuzzy search. Typing "sac" finds "Sạc USB-C 20 W", and a typo like "thinkpda" still finds the ThinkPad.

## What helped when working with Kiro

### Steering files, so I don't repeat the rules

The repo came with 3 steering files: `product.md`, `tech.md` and `structure.md`. [Kiro includes them in every interaction by default](https://kiro.dev/docs/steering/). For example, `tech.md` says money is an integer number of VND and the backend is the source of truth for prices and stock, and the agent kept to that.

### Only the stages we had time for

AgentWorks runs in 2 phases, Define and Deliver, and waits for approval after each stage. With only 90 minutes, we chose the Lean level and skipped the optional stages. It also keeps an audit log of every request, so it was easy to look back at what happened.

### 4 agents, and no shared files

For the frontend I ran 4 agents in parallel, each on its own files:

* the shared layout
* the store pages
* the buying pages
* the admin pages

No 2 agents touched the same file, so their work did not conflict.

## The hard part: I kept changing the UI

The first version worked but looked plain, so I kept changing direction:

1. A new color palette.
2. Dark mode, which the brief said was not needed.
3. 2 languages.
4. shadcn/ui components.
5. Shadows and glow, then back to a flat look.

At one point I told the agent to drop the mono font, then had to bring it back, because the brand guide asks for JetBrains Mono for numbers.

<div class="large">

![The finished Take Ownership store: home page with search and filters, MacBook Air product page, mobile view and cart](./images/kiro-store-golden-grid.png)

</div>

The agent made each change in minutes, but every change of mind cost time I did not have. In the end the shop worked, but I was still not happy with how it looked.

## What I would do differently

* **Read the brand guide first.** Then settle the design before writing the first prompt. AI can build a UI fast, but it can't decide what looks good for me.
* **Keep understanding the code.** AI helps me move fast, but I still have to own every line we ship.

The results were not out yet when I wrote this. The code is on GitHub: [k1enn/ecom-kiro](https://github.com/k1enn/ecom-kiro).

Thanks Thy and Phat for being on this ride with me. Hope we get to build something together again.

<div class="large">

![Our team of 3 taking a selfie at the AWS office](./images/image-4.png)

</div>

Before this, I was on stage at [AWS Student Community Day 2026](/blog/aws-students-community-day-2026/).
