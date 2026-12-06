"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { CheckCircle2, AlertTriangle, XCircle, HelpCircle, Search } from "lucide-react";

export type ProvinceMatrixRow = {
  provinceId: number;
  province: string;
  slug: string;
  status: string;
  source: string | null;
  sourceCount: number | null;
  displayedCount: number | null;
  unlocatedCount: number | null;
  responseMs: number | null;
};

type FilterKey = "all" | "operational" | "partial" | "unsupported" | "error" | "unknown";

function provinceBadge(status: string) {
  switch (status) {
    case "operational":
      return { label: "Çalışıyor", icon: <CheckCircle2 size={13} aria-hidden="true" />, cls: "status-ok" };
    case "partial":
      return { label: "Kısmi veri", icon: <AlertTriangle size={13} aria-hidden="true" />, cls: "status-warn" };
    case "unsupported":
      return { label: "Resmî yönlendirme", icon: <AlertTriangle size={13} aria-hidden="true" />, cls: "status-muted" };
    case "error":
      return { label: "Başarısız", icon: <XCircle size={13} aria-hidden="true" />, cls: "status-err" };
    default:
      return { label: "Bekleniyor", icon: <HelpCircle size={13} aria-hidden="true" />, cls: "status-muted" };
  }
}

export function StatusMatrix({ provinces }: { provinces: ProvinceMatrixRow[] }) {
  const [filter, setFilter] = useState<FilterKey>("all");
  const [query, setQuery] = useState("");

  const counts = useMemo(() => {
    const map: Record<FilterKey, number> = {
      all: provinces.length,
      operational: 0,
      partial: 0,
      unsupported: 0,
      error: 0,
      unknown: 0,
    };
    for (const p of provinces) {
      if (p.status in map) {
        map[p.status as FilterKey] += 1;
      } else {
        map.unknown += 1;
      }
    }
    return map;
  }, [provinces]);

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase("tr-TR");
    return provinces.filter((p) => {
      if (filter !== "all" && p.status !== filter) return false;
      if (!q) return true;
      return (
        p.province.toLocaleLowerCase("tr-TR").includes(q) ||
        (p.source && p.source.toLocaleLowerCase("tr-TR").includes(q)) ||
        String(p.provinceId) === q
      );
    });
  }, [provinces, filter, query]);

  const filterOptions: { key: FilterKey; label: string }[] = [
    { key: "all", label: "Tümü" },
    { key: "operational", label: "Çalışıyor" },
    { key: "partial", label: "Kısmi" },
    { key: "unsupported", label: "Resmî link" },
    { key: "error", label: "Başarısız" },
  ];

  return (
    <div className="status-matrix">
      <div className="status-matrix-controls">
        <div className="status-filter-bar" role="group" aria-label="İl durum filtresi">
          {filterOptions.map((opt) => (
            <button
              key={opt.key}
              type="button"
              className={filter === opt.key ? "on" : ""}
              aria-pressed={filter === opt.key}
              onClick={() => setFilter(opt.key)}
            >
              <span>{opt.label}</span>
              <small>{counts[opt.key]}</small>
            </button>
          ))}
        </div>
        <label className="status-search-box">
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="İl, plaka veya kaynak ara…"
            aria-label="81 il tablosunda ara"
          />
        </label>
      </div>

      {filtered.length === 0 ? (
        <p className="status-empty-filter">
          Seçilen filtreyle eşleşen il bulunamadı.{" "}
          <button
            type="button"
            onClick={() => {
              setFilter("all");
              setQuery("");
            }}
          >
            Tüm illeri göster
          </button>
        </p>
      ) : (
        <div className="status-table-wrap">
          <table className="status-table">
            <thead>
              <tr>
                <th scope="col">Plaka</th>
                <th scope="col">İl</th>
                <th scope="col">Durum</th>
                <th scope="col">Kaynak</th>
                <th scope="col">Gösterilen / Kaynak</th>
                <th scope="col">Konumsuz</th>
                <th scope="col">Yanıt</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => {
                const badge = provinceBadge(p.status);
                return (
                  <tr key={p.provinceId}>
                    <td className="num">{p.provinceId}</td>
                    <td>
                      <Link className="status-province-link" href={`/nobetci-eczane/${p.slug}`}>
                        {p.province}
                      </Link>
                    </td>
                    <td>
                      <span className={`status-pill ${badge.cls}`}>
                        {badge.icon}
                        {badge.label}
                      </span>
                    </td>
                    <td>{p.source ?? "—"}</td>
                    <td className="num">
                      {p.displayedCount !== null ? `${p.displayedCount} / ${p.sourceCount ?? p.displayedCount}` : "—"}
                    </td>
                    <td className="num">{p.unlocatedCount !== null ? p.unlocatedCount : "—"}</td>
                    <td className="num">{p.responseMs !== null ? `${p.responseMs} ms` : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
