// Regenerates lib/district-guides.json from TürkiyeAPI (public administrative data): one entry per district,
// keyed by the same province slug the city guides use. Run by hand when districts change: node scripts/build-district-guides.mjs
import { writeFileSync } from 'node:fs';
const norm = s => s.toLocaleLowerCase('tr').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i');
const slug = s => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const get = async url => { for (let i = 0; i < 4; i++) { const r = await fetch(url); if (r.ok) return r.json(); await new Promise(f => setTimeout(f, 1000 * (i + 1))); } throw new Error(`fetch failed: ${url}`); };
const provinces = (await get('https://api.turkiyeapi.dev/v2/provinces?limit=100&offset=0')).data;
const out = [];
for (const p of provinces.sort((a, b) => a.id - b.id)) {
  const ds = (await get(`https://api.turkiyeapi.dev/v2/provinces/${p.id}/districts?limit=100`)).data;
  const city = norm(p.name).replace(/[^a-z]/g, '');
  for (const d of ds.sort((a, b) => a.name.localeCompare(b.name, 'tr'))) out.push([city, slug(d.name), d.name]);
}
writeFileSync(new URL('../lib/district-guides.json', import.meta.url), JSON.stringify(out) + '\n');
console.log(`${out.length} districts in ${provinces.length} provinces`);
