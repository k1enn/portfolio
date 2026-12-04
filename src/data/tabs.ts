// Site sections. Each tab has its own URL so search engines can list it as a sitelink.
// Home renders them as tabs, other pages as links. Path shows in the title bar; title and description feed the page meta.
export const TABS = [
  {
    id: "home",
    href: "/",
    label: "whoami",
    path: "~",
    title: "Trung Kien (k1en) — Software Engineer",
    description: "Portfolio of Trung Kien, a software engineer from Vietnam. Projects, work experience, tech stack, and notes on back-end development and systems.",
  },
  {
    id: "projects",
    href: "/projects/",
    label: "projects",
    path: "~/projects",
    title: "Projects — Trung Kien",
    description: "Projects by Trung Kien: internal management systems, web apps, and mobile apps built with Next.js, React, Node.js, and Flutter.",
  },
  {
    id: "experience",
    href: "/experience/",
    label: "experience",
    path: "~/experience",
    title: "Experience — Trung Kien",
    description: "Work and study of Trung Kien, a software engineer from Vietnam: internal company systems, leading a small team, and CI/CD on Cloudflare.",
  },
  {
    id: "tech",
    href: "/tech/",
    label: "tech",
    path: "~/tech",
    title: "Tech Stack — Trung Kien",
    description: "Languages, frameworks, databases, and cloud tools Trung Kien works with, from Next.js and NestJS to PostgreSQL, AWS, and Cloudflare.",
  },
  {
    id: "blog",
    href: "/blog/",
    label: "blog",
    path: "~/blog",
    title: "Blog — Trung Kien",
    description: "Notes on back-end development, systems, and what I learn.",
  },
  {
    id: "contact",
    href: "/contact/",
    label: "contact",
    path: "~/contact",
    title: "Contact — Trung Kien",
    description: "Reach Trung Kien by email, GitHub, LinkedIn, and other links.",
  },
];
