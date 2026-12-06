import districtRows from "./district-guides.json";
import { PROVINCES_META } from "./province-bounds";
import type { DistrictDTO, ProvinceDTO, RegionsResult } from "./regions";

const provinceById = new Map(PROVINCES_META.map((p) => [p.id, p]));

const staticProvinces: ProvinceDTO[] = PROVINCES_META.map((p) => ({
  id: p.id,
  name: p.name,
  lat: p.center[0],
  lng: p.center[1],
}));

const districtsByProvinceId = new Map<number, DistrictDTO[]>();
let nextSyntheticId = 10_000;
const slugToProvinceId = new Map(PROVINCES_META.map((p) => [p.slug, p.id]));

for (const [citySlug, , name] of districtRows as [string, string, string][]) {
  const pid = slugToProvinceId.get(citySlug);
  if (!pid) continue;
  const list = districtsByProvinceId.get(pid) ?? [];
  list.push({ id: nextSyntheticId++, name, provinceId: pid });
  districtsByProvinceId.set(pid, list);
}
// Ensure provinces that have a "Merkez" central district include it if missing from district-guides.json.
for (const p of PROVINCES_META) {
  const list = districtsByProvinceId.get(p.id) ?? [];
  if (list.length === 0) {
    list.push({ id: nextSyntheticId++, name: "Merkez", provinceId: p.id });
    districtsByProvinceId.set(p.id, list);
  }
}

export function fallbackRegions(provinceId?: number): RegionsResult | undefined {
  if (provinceId === undefined) {
    return {
      regions: staticProvinces.map((p) => ({ ...p })),
      kind: "provinces",
      source: "TürkiyeAPI",
      datasetVersion: "static-fallback",
      lastUpdated: "2026-12-01",
    };
  }
  if (!provinceById.has(provinceId)) return undefined;
  const rows = districtsByProvinceId.get(provinceId) ?? [];
  return {
    regions: rows.map((d) => ({ ...d })),
    kind: "districts",
    provinceId,
    source: "TürkiyeAPI",
    datasetVersion: "static-fallback",
    lastUpdated: "2026-12-01",
  };
}
