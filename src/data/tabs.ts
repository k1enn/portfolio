// Site sections. Each tab has its own URL so search engines can list it as a sitelink.
// Home renders them as tabs, other pages as links. Path shows in the title bar; name, description and schema feed the page meta.
type PageType = "ProfilePage" | "CollectionPage" | "ContactPage";
type Tab = { id: string; href: string; label: string; path: string; name: string; title?: string; description: string; schema: PageType };

const tabs: Tab[] = [
  {
    id: "home",
    name: "Home",
    schema: "ProfilePage",
    href: "/",
    label: "whoami",
    path: "~",
    title: "k1en",
    description: "Portfolio of Trung Kien, a software engineer from Vietnam. Projects, work experience, tech stack, and notes on back-end development and systems.",
  },
  {
    id: "projects",
    name: "Projects",
    schema: "CollectionPage",
    href: "/projects/",
    label: "projects",
    path: "~/projects",
    description: "Projects by Trung Kien: internal management systems, web apps, and mobile apps built with Next.js, React, Node.js, and Flutter.",
  },
  {
    id: "experience",
    name: "Experience",
    schema: "ProfilePage",
    href: "/experience/",
    label: "experience",
    path: "~/experience",
    description: "Work and study of Trung Kien, a software engineer from Vietnam: internal company systems and CI/CD on Cloudflare.",
  },
  {
    id: "tech",
    name: "Tech Stack",
    schema: "ProfilePage",
    href: "/tech/",
    label: "tech",
    path: "~/tech",
    description: "Languages, frameworks, databases, and cloud tools Trung Kien works with, from Next.js and NestJS to PostgreSQL, AWS, and Cloudflare.",
  },
  {
    id: "writing",
    name: "Writing",
    schema: "CollectionPage",
    href: "/blog/", // the URL predates the name; kept so links and search results still work
    label: "writing",
    path: "~/writing",
    description: "Real errors and how I fixed them: Proxmox homelab, GitLab Runner, Cloudflare Workers and Durable Objects, plus notes from AWS community events.",
  },
  {
    id: "contact",
    name: "Contact",
    schema: "ContactPage",
    href: "/contact/",
    label: "contact",
    path: "~/contact",
    description: "Reach Trung Kien by email, GitHub, LinkedIn, and other links.",
  },
];

// Title defaults to label. Naming: a countable noun that names a list is plural (projects); anything else stays as is (experience, tech, writing, contact).
export const TABS = tabs.map((t) => ({ ...t, title: t.title ?? t.label }));
