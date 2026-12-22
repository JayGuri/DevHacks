// Runs after the build. Turns the public pages into real HTML, and writes robots.txt and sitemap.xml.
// Everything else gets app.html, an empty shell that search engines are told to skip.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { render } from "./.prerender/prerender.js";

const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
const site = (process.env.SITE_URL ?? (host ? `https://${host}` : "")).replace(/\/$/, "");
const template = readFileSync("dist/index.html", "utf8");
const escape = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

const pages = [
  {
    file: "index.html", path: "/", title: "ARFL: federated learning that survives liars",
    description: "Run real asynchronous federated learning in your browser. Attack it seven ways, watch the Byzantine defence work live, and put a number on privacy. No account needed.",
  },
  {
    file: "learn.html", path: "/learn", title: "How asynchronous, attack-resistant federated learning works | ARFL",
    description: "How ARFL averages late updates, tells slow devices from hostile ones, resists poisoned updates and measures differential privacy, with measured results.",
  },
];

const about = {
  "@context": "https://schema.org", "@type": "WebApplication", name: "ARFL",
  alternateName: "Asynchronous Robust Federated Learning", description: pages[0].description,
  applicationCategory: "EducationalApplication", operatingSystem: "Any", browserRequirements: "Requires JavaScript",
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD" }, sameAs: "https://github.com/JayGuri/DevHacks",
  ...(site && { url: `${site}/`, image: `${site}/og.png` }),
};

function put(html, from, to) {
  if (!html.includes(from)) throw new Error(`index.html no longer contains ${from}`);
  return html.replace(from, () => to);
}

const HEAD = "<!--head-->";
const ROOT = '<div id="root"></div>';
const TITLE = "<title>ARFL</title>";

for (const { file, path, title, description } of pages) {
  const tags = [
    `<meta name="description" content="${escape(description)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="ARFL" />`,
    `<meta property="og:title" content="${escape(title)}" />`,
    `<meta property="og:description" content="${escape(description)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    ...(site ? [
      `<link rel="canonical" href="${site}${path}" />`,
      `<meta property="og:url" content="${site}${path}" />`,
      `<meta property="og:image" content="${site}/og.png" />`,
      `<meta property="og:image:width" content="1200" />`,
      `<meta property="og:image:height" content="630" />`,
      `<meta property="og:image:alt" content="ARFL. A timetable of updates from many devices, some of them refused." />`,
    ] : []),
    ...(path === "/" ? [`<script type="application/ld+json">${JSON.stringify(about).replace(/</g, "\\u003c")}</script>`] : []),
  ];
  let html = put(template, TITLE, `<title>${escape(title)}</title>`);
  html = put(html, HEAD, tags.join("\n    "));
  writeFileSync(`dist/${file}`, put(html, ROOT, `<div id="root">${render(path)}</div>`));
}
writeFileSync("dist/app.html", put(template, HEAD, `<meta name="robots" content="noindex" />`));
writeFileSync("dist/robots.txt", `User-agent: *\nDisallow: /api/\n${site ? `\nSitemap: ${site}/sitemap.xml\n` : ""}`);
if (site) {
  const urls = pages.map(({ path }) => `  <url><loc>${site}${path}</loc></url>`).join("\n");
  writeFileSync("dist/sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
}
rmSync(".prerender", { recursive: true });
console.log(`Prerendered ${pages.length} pages${site ? ` for ${site}` : "; set SITE_URL for canonical links and a sitemap"}`);
