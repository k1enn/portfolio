---
title: "Wrapped up the challenge on AWS re:Invent 2026"
description: "My team built a full online store in 90 minutes with Kiro at the AWS re:Invent 2026 Watch & Build Party. Notes on the stack, teamwork, and working with AI."
publishDate: 2026-12-05
tags: ["AWS", "FCAJ"]
draft: false
---

Just wrapped up the Kiro Crew challenge on AWS re:Invent 2026 Watch & Build Party with Dorothy Tran and Phat Le, and I wanted to share a few thoughts.

<div class="small">

![View over the Saigon River in Ho Chi Minh City](./images/image-6.png)

</div>

## The challenge

The task was to build a web shop for Take Ownership, a shop that sells refurbished laptops, phones and tablets. We had 90 minutes, and we had to build it with Kiro and the AgentWorks workflow.

The shop has 2 parts:

* **Store**: a product grid with search and filters, a product page, a cart, and a checkout with no online payment.
* **Admin**: a product table where the owner adds and edits devices, and an order table.

There were also business rules to get right. Every device has a condition grade (A, B, C or Parts) and a battery percentage. Shipping is free from a 500.000 ₫ subtotal and costs 30.000 ₫ below that. A sold out device can't be bought, and placing an order lowers the stock.

## The stack

The organizers fixed the stack, so every team used the same one:

* **Frontend**: React, TypeScript and Vite
* **Backend**: Python 3.12 with FastAPI, managed by uv
* **Data**: 1 SQLite file through SQLAlchemy Core, with no raw SQL
* **Tests**: Vitest, pytest, and 1 Playwright test that places a real order

On top of that, the frontend uses Tailwind, shadcn/ui, TanStack Query, React Hook Form, React Router and react-i18next.

## How we split the work

We had to build a full online store in a short time. At first I was a bit worried, because there was a lot to do and not much time. Once we split the work clearly, things got much lighter than I expected. Each of us owned one part, and when someone got stuck, we all jumped in to help.

I set up the first version of the project, then handed the backend to my teammates and focused on the frontend: the home page, product page, cart, checkout and the first admin pages. My teammates took over the backend and database, the Docker setup, and extras like deleting products, changing an order's status, and order lookup by phone number.

<div class="small">

![Participants with laptops watching a duck race game on the projector at the Watch & Build Party](./images/image-5.png)

</div>

What I remember most is the feeling of being trusted. I took on a big part of the code, and Thy and Phat were always ready to cover the parts I couldn't get to in time. Some nights we fixed bugs until late, but seeing the product finally work made it worth it.

I also added 1 feature of my own: fuzzy search. Typing "sac" finds "Sạc USB-C 20 W", and a typo like "thinkpda" still finds the ThinkPad.

## Working with Kiro

The repo came with 3 steering files: `product.md`, `tech.md` and `structure.md`. Kiro includes them in every chat, so I did not have to repeat the rules. For example, `tech.md` says money is an integer number of VND and the backend is the source of truth for prices and stock, and the agent kept to that.

AgentWorks runs in 2 phases, Define and Deliver, and waits for approval after each stage. With only 90 minutes, we chose the Lean level and skipped the optional stages. It also keeps an audit log of every request, which made it easy to look back at what happened.

For the frontend I ran 4 agents in parallel, each on its own files: the shared layout, the store pages, the buying pages and the admin pages. No 2 agents touched the same file, so their work did not conflict.

I also learned how to work with AI in a better way. AI helps you move fast, but you still need to understand what you're building and own every line you ship.

## The hard part: the UI

The hardest part for me was the UI. The first version worked but looked plain, so I kept changing direction: a new color palette, dark mode (which the brief said was not needed), 2 languages, shadcn/ui components, then shadows and glow, then back to a flat look. At one point I told the agent to drop the mono font, then had to bring it back, because the brand guide asks for JetBrains Mono for numbers.

<div class="large">

![The Take Ownership store in a golden ratio grid: home page, product page, mobile view and cart](./images/kiro-store-golden-grid.png)

</div>

The agent made each change in minutes, but every change of mind cost time I did not have. In the end the shop worked, but I was still not happy with how it looked.

My lesson: AI can build a UI fast, but it can't decide what looks good for me. Next time I will read the brand guide first and settle the design before I write the first prompt.

## What's next

The results are not out yet. The code is on GitHub: [k1enn/ecom-kiro](https://github.com/k1enn/ecom-kiro).

Thanks Thy and Phat for being on this ride with me. Hope we get to build something together again.

<div class="large">

![Our team of 3 taking a selfie at the AWS office](./images/image-4.png)

</div>
