import { siteOrigin } from "@/lib/site-config";
import { cityGuides } from "@/lib/city-guides";
import { districtGuides } from "@/lib/district-guides";

// Only indexable pages: /kvkk is noindex, so it stays out of the sitemap.
const fixed = [
  "/",
  "/veri-kaynaklari",
  "/nobetci-eczane-rehberi",
  "/status",
  "/gizlilik",
  "/cerez-politikasi",
  "/kullanim-kosullari",
  "/iletisim",
];
const daily = [
  ...cityGuides.map((city) => `/nobetci-eczane/${city.slug}`),
  ...districtGuides.map((d) => `/nobetci-eczane/${d.city}/${d.slug}`),
];

export function GET() {
  const url = (path: string, extra = "") => `  <url>\n    <loc>${siteOrigin}${path}</loc>${extra}\n  </url>`;
  const entries = [
    ...fixed.slice(0, 4).map((p) => url(p)),
    ...daily.map((p) => url(p, "\n    <changefreq>daily</changefreq>")),
    ...fixed.slice(4).map((p) => url(p)),
  ].join("\n");
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`,
    { headers: { "Content-Type": "application/xml; charset=utf-8" } },
  );
}
