import Link from "next/link";
import type { Metadata } from "next";
import { ArrowLeft, ArrowUpRight, ChevronRight, ShieldCheck } from "lucide-react";
import { notFound } from "next/navigation";
import { SiteMark } from "@/components/site-mark";
import { SiteFooter } from "@/components/site-footer";
import { CityGuideSearch } from "@/components/city-guide-search";
import { getCityGuide } from "@/lib/city-guides";
import { getDistrictGuide, districtsOf, addressInDistrict } from "@/lib/district-guides";
import { todaysDuty, turkeyDateLabel } from "@/lib/city-duty";
import { officialListFor } from "@/lib/official-lists";
import { normalized } from "@/lib/places";
import { siteOrigin, ogImage } from "@/lib/site-config";
import {
  pharmacyDisplayAddress, pharmacyDisplayName, pharmacyDirections,
  pharmacyPhoneDisplay, pharmacyPhoneLink, pharmacyTimestamp,
} from "@/lib/pharmacy-presentation";

// Same rendering model as the province guide: today's list is read live per request (providers cache it),
// then narrowed to the records whose address names this district. Nothing is guessed: a district with no
// such record today says so and shows the province's list under that label. The page stays indexable every
// day: a noindex that comes and goes with the daily list made search engines drop and rarely recrawl it.
export const dynamic = "force-dynamic";
export function generateStaticParams() {
  return [] as { city: string; district: string }[];
}

type Params = Promise<{ city: string; district: string }>;

async function load(params: Params) {
  const { city: citySlug, district: slug } = await params;
  const city = getCityGuide(citySlug);
  const district = city ? getDistrictGuide(city.slug, slug) : undefined;
  if (!city || !district) return null;
  const duty = await todaysDuty(city.name);
  const places = (duty?.places ?? []).filter((p) => addressInDistrict(p.address, district.name)).slice(0, 150);
  // Shown only when no record names the district: the province's list, clearly labelled as such.
  const provincePlaces = places.length ? [] : (duty?.places ?? []).slice(0, 40);
  const official = officialListFor(city.name)?.pages.find((p) => normalized(p.district) === normalized(district.name));
  return { city, district, duty, places, provincePlaces, official };
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const data = await load(params);
  if (!data) return {};
  const { city, district, places } = data;
  const date = turkeyDateLabel();
  const title = `${city.name} ${district.name} Nöbetçi Eczane — Bugün ${date}, En Yakın Açık Eczaneler | Şimdi Açık`;
  const description = places.length
    ? `${date} ${city.name} ${district.name} nöbetçi eczaneler: bugün ${places.length} eczane nöbette. En yakın açık eczanenin adresi, telefonu ve yol tarifi; resmî nöbet kaynaklarından.`
    : `${city.name} ${district.name} nöbetçi eczaneler: bugünkü liste, en yakın açık eczanenin adresi, telefonu ve yol tarifi. Gitmeden önce telefonla teyit edin.`;
  const canonical = `/nobetci-eczane/${city.slug}/${district.slug}`;
  return {
    title: { absolute: title },
    description,
    alternates: { canonical },
    openGraph: { images: [ogImage], type: "website", locale: "tr_TR", url: siteOrigin + canonical, siteName: "Şimdi Açık", title, description },
  };
}

export default async function DistrictGuidePage({ params }: { params: Params }) {
  const data = await load(params);
  if (!data) notFound();
  const { city, district, duty, places, provincePlaces, official } = data;
  const cityUrl = `/nobetci-eczane/${city.slug}`;
  const canonical = `${siteOrigin}${cityUrl}/${district.slug}`;
  const siblings = districtsOf(city.slug).filter((d) => d.slug !== district.slug);

  const breadcrumbs = {
    "@context": "https://schema.org", "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Ana sayfa", item: siteOrigin },
      { "@type": "ListItem", position: 2, name: "Nöbetçi eczane rehberi", item: siteOrigin + "/nobetci-eczane-rehberi" },
      { "@type": "ListItem", position: 3, name: city.name, item: siteOrigin + cityUrl },
      { "@type": "ListItem", position: 4, name: district.name, item: canonical },
    ],
  };
  const schema = {
    "@context": "https://schema.org", "@type": "WebPage", "@id": canonical + "#webpage", url: canonical,
    name: `${district.name} nöbetçi eczaneler`, inLanguage: "tr-TR", isPartOf: { "@id": siteOrigin + "/#website" },
    about: { "@type": "Place", name: `${district.name}, ${city.name}`, containedInPlace: { "@type": "City", name: city.name } },
    ...(places.length ? { mainEntity: { "@type": "ItemList", name: `${district.name} bugün nöbetçi eczaneler`, numberOfItems: places.length,
      itemListElement: places.map((place, index) => ({ "@type": "ListItem", position: index + 1, item: {
        "@type": "Pharmacy", name: pharmacyDisplayName(place.name), address: pharmacyDisplayAddress(place.address),
        ...(place.phone ? { telephone: place.phone } : {}), geo: { "@type": "GeoCoordinates", latitude: place.lat, longitude: place.lng },
      } })) } } : {}),
  };
  const faqs = [
    { q: `${district.name} nöbetçi eczaneleri nerede yayımlanır?`, a: `${district.name} için nöbet listesi ${city.source.name} tarafından yayımlanır. Bu sayfa o günkü listeden adresinde ${district.name} geçen eczaneleri gösterir.` },
    { q: `${district.name} nöbetçi eczanesi saat kaça kadar açık?`, a: "Nöbet başlangıç ve bitiş saatleri tarihe ve eczaneye göre değişebilir. Kaynak bitiş saatini verdiyse eczanenin altında gösterilir; gitmeden önce telefonla teyit edin." },
    { q: "Listede eczane yoksa ne yapmalıyım?", a: `${city.name} il listesinde komşu ilçelerdeki nöbetçi eczaneleri görebilir veya konumunuzla en yakın eczaneyi arayabilirsiniz.` },
  ];

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, "\\u003c") }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbs).replace(/</g, "\\u003c") }} />
      <header className="header city-guide-header">
        <SiteMark />
        <div className="header-actions">
          <Link className="legal-back" href={cityUrl}><ArrowLeft size={15} />{city.name}</Link>
        </div>
      </header>

      <main className="city-guide-main">
        <nav className="city-guide-breadcrumb" aria-label="Sayfa yolu">
          <Link href="/">Ana sayfa</Link>
          <ChevronRight size={13} aria-hidden="true" />
          <Link href="/nobetci-eczane-rehberi">Rehber</Link>
          <ChevronRight size={13} aria-hidden="true" />
          <Link href={cityUrl}>{city.name}</Link>
          <ChevronRight size={13} aria-hidden="true" />
          <span aria-current="page">{district.name}</span>
        </nav>

        <section className="city-hero">
          <div className="city-hero-badge">
            <span className="live-dot" aria-hidden="true" />
            <span>Nöbetçi Eczane Rehberi</span><span>•</span><span>{city.name}</span>
          </div>
          <h1 className="city-hero-title">{district.name} Nöbetçi Eczaneleri</h1>
          <p className="city-hero-description">
            {places.length
              ? `${city.name} ${district.name} ilçesinde bugün ve bu gece nöbetçi olan eczaneler: adres, telefon ve yol tarifi. Gitmeden önce telefonla teyit edin.`
              : `${district.name} için bugünkü listede ilçe adıyla eşleşen kayıt yok. ${city.name} il listesinden komşu ilçelerdeki nöbetçi eczanelere bakabilirsiniz.`}
          </p>
          <div className="city-hero-source-pill">
            <ShieldCheck size={16} />
            <span>Resmî nöbet listesi: <strong>{official ? `${city.source.name} · ${district.name}` : city.source.name}</strong></span>
            <a href={official?.url ?? city.source.url} target="_blank" rel="noreferrer" title="Resmî nöbet listesini aç">Aç <ArrowUpRight size={13} /></a>
          </div>
        </section>

        <section className="city-duty" aria-labelledby="city-duty-title">
          <h2 id="city-duty-title">{district.name} bugün nöbetçi eczaneler</h2>
          {places.length ? (
            <>
              <p className="city-duty-meta">{places.length} eczane · Kaynak: {duty!.source} · Son kontrol {pharmacyTimestamp(duty!.fetchedAt)}. Gitmeden önce telefonla teyit et.</p>
              <ol className="city-duty-list">
                {places.map((place) => (
                  <li key={place.id}>
                    <strong>{pharmacyDisplayName(place.name)}</strong>
                    <span>{pharmacyDisplayAddress(place.address)}</span>
                    <span className="city-duty-actions">
                      {place.phone && <a href={pharmacyPhoneLink(place.phone)}>{pharmacyPhoneDisplay(place.phone)}</a>}
                      <a href={pharmacyDirections(place)} data-dc-event="directions_clicked" target="_blank" rel="noreferrer">Yol tarifi</a>
                    </span>
                    {place.closes && <small>Nöbet bitişi: {pharmacyTimestamp(place.closes)}</small>}
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <p className="city-duty-meta">
              {duty ? <>Bugünkü listede {district.name} adını taşıyan kayıt bulunamadı. </> : <>Bugünün listesi şu an alınamadı. </>}
              <Link href={cityUrl}>{city.name} nöbetçi eczaneleri</Link> sayfasında tüm ili görebilir
              {official ? <> veya <a href={official.url} target="_blank" rel="noreferrer">{district.name} resmî nöbet sayfasını</a> açabilir</> : null}siniz.
            </p>
          )}
          {provincePlaces.length > 0 && (
            <>
              <h3 className="city-duty-subtitle">{city.name} genelinde bugün nöbetçi eczaneler</h3>
              <p className="city-duty-meta">Bu kayıtlar {district.name} ilçesine değil, {city.name} iline aittir; adreslerden en yakınını seçebilirsin. Kaynak: {duty!.source} · Son kontrol {pharmacyTimestamp(duty!.fetchedAt)}.</p>
              <ol className="city-duty-list">
                {provincePlaces.map((place) => (
                  <li key={place.id}>
                    <strong>{pharmacyDisplayName(place.name)}</strong>
                    <span>{pharmacyDisplayAddress(place.address)}</span>
                    <span className="city-duty-actions">
                      {place.phone && <a href={pharmacyPhoneLink(place.phone)}>{pharmacyPhoneDisplay(place.phone)}</a>}
                      <a href={pharmacyDirections(place)} data-dc-event="directions_clicked" target="_blank" rel="noreferrer">Yol tarifi</a>
                    </span>
                    {place.closes && <small>Nöbet bitişi: {pharmacyTimestamp(place.closes)}</small>}
                  </li>
                ))}
              </ol>
              {duty!.places.length > provincePlaces.length && <p className="city-duty-meta"><Link href={cityUrl}>{city.name} listesinin tamamı ({duty!.places.length} eczane)</Link></p>}
            </>
          )}
        </section>

        {(city.live || places.length > 0) && <CityGuideSearch city={city.name} />}

        <p className="city-duty-meta"><Link href="/veri-kaynaklari">Veri kaynakları, güncellik ve doğrulama yöntemi</Link></p>
        <section className="city-faq-section" aria-labelledby="city-faq-title">
          <h2 id="city-faq-title">{district.name} Nöbetçi Eczaneleri Hakkında Sıkça Sorulanlar</h2>
          <div className="city-faq-list">
            {faqs.map((faq, i) => <div key={i} className="city-faq-item"><h3>{faq.q}</h3><p>{faq.a}</p></div>)}
          </div>
        </section>

        <nav className="city-guide-related" aria-label={`${city.name} ilçeleri`}>
          <h2>{city.name} İlçeleri</h2>
          <div className="city-related-grid">
            <Link href={cityUrl} className="city-related-card"><span>Tüm {city.name}</span><ChevronRight size={16} /></Link>
            {siblings.map((item) => (
              <Link href={`${cityUrl}/${item.slug}`} key={item.slug} className="city-related-card"><span>{item.name}</span><ChevronRight size={16} /></Link>
            ))}
          </div>
        </nav>
      </main>

      <SiteFooter />
    </>
  );
}
