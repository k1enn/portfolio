import {
  SiFlutter,
  SiDotnet,
  SiNodedotjs,
  SiExpress,
  SiReact,
  SiMongodb,
  SiFirebase,
  SiCloudflare,
  SiPostgresql,
  SiNextdotjs,
  SiNestjs,
  SiAstro,
  SiSqlite,
  SiHono,
  SiDrizzle,
  SiShadcnui,
  SiBackblaze,
  SiWordpress,
} from "react-icons/si";
import { FaJava, FaAws } from "react-icons/fa";
import { DiMsqlServer } from "react-icons/di";
import categories from "../data/technologies.json";

const ICONS = {
  SiFlutter,
  SiDotnet,
  SiNodedotjs,
  SiExpress,
  SiReact,
  SiMongodb,
  SiFirebase,
  SiCloudflare,
  SiPostgresql,
  SiNextdotjs,
  SiNestjs,
  SiAstro,
  SiSqlite,
  SiHono,
  SiDrizzle,
  SiShadcnui,
  SiBackblaze,
  SiWordpress,
  FaJava,
  FaAws,
  DiMsqlServer,
};


function TechIcon({ name }) {
  if (name === "IconifyElysia") {
    return (
      <>
        <img
          className="tech-pill-icon tech-pill-icon--img tech-elysia-light"
          src="https://api.iconify.design/skill-icons:elysia-light.svg"
          alt=""
          aria-hidden="true"
        />
        <img
          className="tech-pill-icon tech-pill-icon--img tech-elysia-dark"
          src="https://api.iconify.design/skill-icons:elysia-dark.svg"
          alt=""
          aria-hidden="true"
        />
      </>
    );
  }
  const Icon = ICONS[name];
  return Icon ? <Icon className="tech-pill-icon" aria-hidden="true" /> : null;
}

export default function Technology() {
  return (
    <dl className="tech-man">
      {categories.map((cat) => (
        <div key={cat.label} className="tech-row">
          <dt className="tech-label">{cat.label}</dt>
          <dd className="tech-cell">
            <ul className="tech-grid">
              {cat.items.map((tech) => (
                <li key={tech.name}>
                  <a
                    className="tech-item"
                    href={tech.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`${tech.name} (opens in new tab)`}
                  >
                    <TechIcon name={tech.icon} />
                    <span>{tech.name}</span>
                  </a>
                </li>
              ))}
            </ul>
          </dd>
        </div>
      ))}
      <style>{`
        /* Same 2 column man page layout as the hero (Header.astro .man). */
        .tech-man { margin: 0; }
        .tech-row {
          display: grid;
          grid-template-columns: 1fr;
          gap: 6px 24px;
          padding: 14px 0;
          border-bottom: 1px dashed var(--line);
        }
        .tech-row:first-child { padding-top: 0; }
        .tech-row:last-of-type { border-bottom: 0; }
        .tech-label {
          font-weight: 800;
          text-transform: uppercase;
          line-height: 1.6;
          padding-top: 5px;
        }
        .tech-cell { margin: 0; min-width: 0; }
        .tech-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(9.5rem, 1fr));
          gap: 2px 8px;
          list-style: none;
          margin: 0;
          padding: 0;
        }
        .tech-item {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 5px 8px;
          color: var(--fg);
          font-size: 0.9rem;
          text-decoration: none;
          white-space: nowrap;
        }
        .tech-item:hover, .tech-item:focus-visible {
          background: var(--fg);
          color: var(--surface);
          outline: none;
        }
        .tech-item:focus-visible { outline: 3px solid var(--fg); outline-offset: 2px; }
        .tech-pill-icon { font-size: 18px; flex-shrink: 0; }
        .tech-pill-icon--img { width: 18px; height: 18px; object-fit: contain; display: block; }
        /* Invert the Elysia bitmap on hover so it reads on the inverted fill. */
        .tech-item:hover .tech-pill-icon--img,
        .tech-item:focus-visible .tech-pill-icon--img { filter: invert(1); }
        .tech-elysia-dark { display: none; }
        @media (prefers-color-scheme: dark) {
          :root:not([data-theme="light"]) .tech-elysia-light { display: none; }
          :root:not([data-theme="light"]) .tech-elysia-dark { display: block; }
        }
        :root[data-theme="dark"] .tech-elysia-light { display: none; }
        :root[data-theme="dark"] .tech-elysia-dark { display: block; }
        :root[data-theme="light"] .tech-elysia-light { display: block; }
        :root[data-theme="light"] .tech-elysia-dark { display: none; }
        @media (min-width: 640px) {
          .tech-row { grid-template-columns: 11rem 1fr; }
        }
      `}</style>
    </dl>
  );
}
