import test from "node:test";
import assert from "node:assert/strict";
import { addressInDistrict, districtGuides, districtsOf, getDistrictGuide } from "../lib/district-guides";
import { cityGuides } from "../lib/city-guides";
import { GET as sitemapGET } from "../app/sitemap.xml/route";

test("district names match whole words of the address only", () => {
  assert.ok(addressInDistrict("Cihan Sok. No:20/A Sıhhıye/Çankaya/ANKARA", "Çankaya"));
  assert.ok(addressInDistrict("Şehsuvar Bey Mah. Kadırga Limanı Cad. No:31/C · Fatih", "Fatih"));
  assert.ok(addressInDistrict("Meram - Selçuklu - Karatay · 6. nöbet bölgesi · Konya", "Selçuklu"));
  assert.ok(!addressInDistrict("Kaleiçi Mah. No:3 · Muratpaşa", "Kale"));
  assert.ok(!addressInDistrict("Yeni Mahalle Cad. No:5 · Keçiören", "Yenimahalle"));
});

test("every district belongs to a province guide, slugs are unique and Merkez is excluded", () => {
  const cities = new Set(cityGuides.map(c => c.slug));
  const keys = new Set<string>();
  for (const d of districtGuides) {
    assert.ok(cities.has(d.city), d.city);
    assert.match(d.slug, /^[a-z0-9-]+$/);
    assert.notEqual(d.slug, "merkez");
    const k = `${d.city}/${d.slug}`; assert.ok(!keys.has(k), k); keys.add(k);
  }
  assert.ok(districtGuides.length > 900);
  assert.equal(getDistrictGuide("istanbul", "kadikoy")?.name, "Kadıköy");
  assert.equal(districtsOf("istanbul").length, 39);
});

test("sitemap lists district guides", async () => {
  const sitemap = await sitemapGET().text();
  assert.ok(sitemap.includes("/nobetci-eczane/istanbul/kadikoy"));
  assert.ok(sitemap.includes("/nobetci-eczane/ankara/cankaya"));
  assert.ok(!sitemap.includes("/merkez<"));
});
