import Link from "next/link";
import type { Metadata } from "next";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  ShieldCheck,
} from "lucide-react";
import { SiteMark } from "@/components/site-mark";
import { cityGuides, getCityGuide } from "@/lib/city-guides";
import { siteOrigin, ogImage } from "@/lib/site-config";
import { CityGuideSearch } from "@/components/city-guide-search";
import { SiteFooter } from "@/components/site-footer";
import { notFound } from "next/navigation";
import { todaysDuty, turkeyDateLabel } from "@/lib/city-duty";
import { districtsOf, addressInDistrict } from "@/lib/district-guides";
import { hasVerifiedCoordinates } from "@/lib/places";
import { officialListFor } from "@/lib/official-lists";
import { OfficialDistrictList } from "@/components/official-district-list";
import {
  pharmacyDisplayAddress,
  pharmacyDisplayName,
  pharmacyDirections,
  pharmacyPhoneDisplay,
  pharmacyPhoneLink,
  pharmacyTimestamp,
} from "@/lib/pharmacy-presentation";

// Each guide carries today's duty list in its HTML (for people and search engines). It is rendered per
// request: the sources are read live (no-store), and the providers' own caches (chamber pages 10 min,
// EczaneAPI a day) keep that cheap. Nothing is built ahead, so builds never call the sources.
export const dynamic = "force-dynamic";
export function generateStaticParams() {
  return [] as { city: string }[];
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ city: string }>;
}): Promise<Metadata> {
  const { city: slug } = await params;
  const city = getCityGuide(slug);
  if (!city) return {};
  // Searches are for "today": the date and the count in the snippet tell the reader this list is current.
  const date = turkeyDateLabel();
  const count = (await todaysDuty(city.name))?.places.length ?? 0;
  const title = `${city.name} Nöbetçi Eczane Listesi — Bugün ${date}, En Yakın Açık Eczaneler | Şimdi Açık`;
  const description = count
    ? `${date} ${city.name} nöbetçi eczaneler: bugün ${count} eczane nöbette. İlçe ilçe en yakın açık eczanenin adresi, telefonu ve yol tarifi; resmî nöbet kaynaklarından.`
    : `${city.name} bugün ve bu gece nöbetçi eczaneler: adres, telefon ve harita. Güncel nöbet kaynaklarını kontrol edin; gitmeden önce telefonla teyit edin.`;
  const canonical = `/nobetci-eczane/${city.slug}`;
  return {
    title: { absolute: title },
    description,
    alternates: { canonical },
    openGraph: {
      images: [ogImage],
      type: "website",
      locale: "tr_TR",
      url: siteOrigin + canonical,
      siteName: "Şimdi Açık",
      title,
      description,
    },
  };
}

export default async function CityGuidePage({
  params,
}: {
  params: Promise<{ city: string }>;
}) {
  const { city: slug } = await params;
  const city = getCityGuide(slug);
  if (!city) notFound();
  const duty = await todaysDuty(city.name);
  const dutyPlaces = duty?.places.slice(0, 150) ?? [];
  const officialList = officialListFor(city.name);

  const hasList = dutyPlaces.length > 0;
  const officialEmpty = duty?.coverageStatus === "official-empty";
  const unavailable = !duty || duty.coverageStatus === "unsupported";
  const canonical = siteOrigin + `/nobetci-eczane/${city.slug}`;
  const breadcrumbs = {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Ana sayfa', item: siteOrigin },
      { '@type': 'ListItem', position: 2, name: 'Nöbetçi eczane rehberi', item: siteOrigin + '/nobetci-eczane-rehberi' },
      { '@type': 'ListItem', position: 3, name: city.name, item: canonical },
    ],
  };
  const schema = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    "@id": canonical + "#webpage",
    url: canonical,
    name: `${city.name} nöbetçi eczaneler`,
    inLanguage: "tr-TR",
    isPartOf: { "@id": siteOrigin + "/#website" },
    about: {
      "@type": "City",
      name: city.name,
      containedInPlace: { "@type": "Country", name: "Türkiye" },
    },
    ...(dutyPlaces.length
      ? {
          mainEntity: {
            "@type": "ItemList",
            name: `${city.name} bugün nöbetçi eczaneler`,
            numberOfItems: dutyPlaces.length,
            itemListElement: dutyPlaces.map((place, index) => ({
              "@type": "ListItem",
              position: index + 1,
              item: {
                "@type": "Pharmacy",
                name: pharmacyDisplayName(place.name),
                address: pharmacyDisplayAddress(place.address),
                ...(place.phone ? { telephone: place.phone } : {}),
                ...(hasVerifiedCoordinates(place)
                  ? {
                      geo: {
                        "@type": "GeoCoordinates",
                        latitude: place.lat,
                        longitude: place.lng,
                      },
                    }
                  : {}),
              },
            })),
          },
        }
      : {}),
  };

  const otherCities = cityGuides.filter((item) => item.slug !== city.slug);
  const districts = districtsOf(city.slug).map((d) => ({ ...d, count: (duty?.places ?? []).filter((p) => addressInDistrict(p.address, d.name)).length }));

  const cityFaqs = [
    {
      q: `${city.name} nöbetçi eczaneleri saat kaça kadar açık?`,
      a: `Nöbet başlangıç ve bitiş saatleri il, ilçe ve tarihe göre değişebilir. Seçtiğiniz eczanenin resmî nöbet kaydını kontrol edin ve gitmeden önce telefonla teyit edin.`,
    },
    {
      q: "İlaç stok durumunu bu siteden görebilir miyim?",
      a: "Sitede ilaç stok bilgisi sunulmuyor. İhtiyacınız olan ürünün bulunup bulunmadığını eczaneyi telefonla arayarak öğrenebilirsiniz.",
    },
    {
      q: "Eczanenin adresine nasıl yol tarifi alabilirim?",
      a: "Eczane kartındaki Yol tarifi bağlantısı, seçilen eczanenin konumunu harita uygulamasında açar. Yolculuk süresi ve güzergâh bilgisi harita uygulaması tarafından sağlanır.",
    },
    {
      q: "Yola çıkmadan önce eczaneyi telefonla aramak neden önerilir?",
      a: hasList
        ? `Liste resmî nöbet kaynaklarından otomatik alınsa da nöbet yerini ve ihtiyaç duyduğunuz ilacın stokta olduğunu doğrulamak için gitmeden önce telefonla aramanız tavsiye edilir.`
        : `Güncel listeyi ${city.source.name} sayfasından açın ve gitmeden önce eczaneyi telefonla arayarak doğrulayın.`,
    },
  ];

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(schema).replace(/</g, "\\u003c"),
        }}
      />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbs).replace(/</g, "\\u003c") }} />
      <header className="header city-guide-header">
        <SiteMark />
        <div className="header-actions">
          <Link className="legal-back" href="/">
            <ArrowLeft size={15} />
            Ana sayfa
          </Link>
        </div>
      </header>

      <main className="city-guide-main">
        {/* Breadcrumb */}
        <nav className="city-guide-breadcrumb" aria-label="Sayfa yolu">
          <Link href="/">Ana sayfa</Link>
          <ChevronRight size={13} aria-hidden="true" />
          <Link href="/nobetci-eczane-rehberi">Rehber</Link>
          <ChevronRight size={13} aria-hidden="true" />
          <span aria-current="page">{city.name}</span>
        </nav>

        {/* Hero Section */}
        <section className="city-hero">
          <div className="city-hero-badge">
            <span className="live-dot" aria-hidden="true" />
            <span>Nöbetçi Eczane Rehberi</span>
            <span>•</span>
            <span>{city.name}</span>
          </div>

          <h1 className="city-hero-title">{city.name} Nöbetçi Eczaneleri</h1>

          <p className="city-hero-description">
            {hasList
              ? `${city.name} genelinde bugün ve bu gece nöbetçi olan eczaneleri harita üzerinde bulun, telefonla arayarak teyit edin ve yol tarifi alın.`
              : `${city.name} için güncel liste bu sayfada şu an gösterilemiyor. Resmî kaynak bağlantısından nöbet listesini kontrol edebilirsiniz.`}
          </p>

          <div className="city-hero-source-pill">
            <ShieldCheck size={16} />
            <span>
              Resmî nöbet listesi: <strong>{city.source.name}</strong>
            </span>
            <a
              href={city.source.url}
              target="_blank"
              rel="noreferrer"
              title="Resmî nöbet listesini aç"
            >
              Aç <ArrowUpRight size={13} />
            </a>
          </div>
        </section>

        {/* Today's list, rendered on the server */}
        <section className="city-duty" aria-labelledby="city-duty-title">
          <h2 id="city-duty-title">{city.name} bugün nöbetçi eczaneler</h2>
          {dutyPlaces.length ? (
            <>
              <p className="city-duty-meta">
                {dutyPlaces.length} eczane · Kaynak:{" "}
                {duty!.sourceKind === "third-party-api"
                  ? `${duty!.source} (üçüncü taraf sağlayıcı)`
                  : duty!.sourceKind === "licensed-api"
                    ? `${duty!.source} (lisanslı sağlayıcı)`
                    : `${duty!.source} (resmî kaynak)`}{" "}
                · Son kontrol {pharmacyTimestamp(duty!.fetchedAt)}
                {duty!.sourceUpdatedAt ? ` · Kaynak güncellemesi ${pharmacyTimestamp(duty!.sourceUpdatedAt)}` : ""}.
                Gitmeden önce telefonla teyit et.
              </p>
              {duty!.places.length > dutyPlaces.length && <p className="city-duty-meta">Bu sayfada {duty!.places.length} kaydın ilk {dutyPlaces.length} tanesi gösteriliyor. İlçe ve konumla aramak için aşağıdaki arama bölümünü kullanın.</p>}
              {duty!.warnings?.length ? <aside className="city-duty-warnings" aria-label="Veri kapsamı"><ul>{duty!.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul></aside> : null}
              <ol className="city-duty-list">
                {dutyPlaces.map((place) => (
                  <li key={place.id}>
                    <strong>{pharmacyDisplayName(place.name)}</strong>
                    <span>{pharmacyDisplayAddress(place.address)}</span>
                    <span className="city-duty-actions">
                      {place.phone && (
                        <a href={pharmacyPhoneLink(place.phone)}>
                          {pharmacyPhoneDisplay(place.phone)}
                        </a>
                      )}
                      <a
                        href={pharmacyDirections(place)}
                        data-dc-event="directions_clicked"
                        target="_blank"
                        rel="noreferrer"
                      >
                        Yol tarifi
                      </a>
                    </span>
                    {!hasVerifiedCoordinates(place) && (
                      <small>Harita konumu doğrulanamadı; telefon ve adres ile teyit et.</small>
                    )}
                    {place.closes && (
                      <small>
                        Nöbet bitişi: {pharmacyTimestamp(place.closes)}
                      </small>
                    )}
                  </li>
                ))}
              </ol>
            </>
          ) : officialEmpty ? (
            <p className="city-duty-meta">
              Resmî kaynak ({city.source.name}) şu an bu il için aktif nöbetçi eczane kaydı bildirmiyor.
              {" "}
              <a href={city.source.url} target="_blank" rel="noreferrer">
                {city.source.name}
              </a>{" "}
              sayfasını kontrol edebilirsiniz.
            </p>
          ) : (
            <>
              <p className="city-duty-meta">
                Bugünün listesi şu an otomatik kaynaklardan alınamadı. Güncel liste için{" "}
                <a href={city.source.url} target="_blank" rel="noreferrer">
                  {city.source.name}
                </a>{" "}
                sayfasını aç.
              </p>
              {officialList && <OfficialDistrictList list={officialList} label={city.name} />}
            </>
          )}
        </section>

        {/* Search & Location Card (only when automated live data is actually available) */}
        {(hasList || (city.live && !unavailable)) && <CityGuideSearch city={city.name} />}

        <p className="city-duty-meta"><Link href="/veri-kaynaklari">Veri kaynakları, güncellik ve doğrulama yöntemi</Link></p>
        {/* FAQ Section */}
        <section className="city-faq-section" aria-labelledby="city-faq-title">
          <h2 id="city-faq-title">
            {city.name} Nöbetçi Eczaneleri Hakkında Sıkça Sorulanlar
          </h2>
          <div className="city-faq-list">
            {cityFaqs.map((faq, i) => (
              <div key={i} className="city-faq-item">
                <h3>{faq.q}</h3>
                <p>{faq.a}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Districts: every district guide of the province, with today's count where the list names it */}
        {districts.length > 0 && (
          <nav className="city-guide-related" aria-label={`${city.name} ilçeleri`}>
            <h2>{city.name} İlçelerine Göre Nöbetçi Eczaneler</h2>
            <div className="city-related-grid">
              {districts.map((d) => (
                <Link href={`/nobetci-eczane/${city.slug}/${d.slug}`} key={d.slug} className="city-related-card">
                  <span>{d.name}{d.count ? ` · ${d.count} eczane` : ""}</span>
                  <ChevronRight size={16} />
                </Link>
              ))}
            </div>
          </nav>
        )}

        {/* Related Cities Navigation */}
        <nav
          className="city-guide-related"
          aria-label="Diğer iller"
        >
          <h2>Diğer İller</h2>
          <div className="city-related-grid">
            {otherCities.map((item) => (
              <Link
                href={`/nobetci-eczane/${item.slug}`}
                key={item.slug}
                className="city-related-card"
              >
                <span>{item.name}</span>
                <ChevronRight size={16} />
              </Link>
            ))}
          </div>
        </nav>
      </main>

      <SiteFooter />
    </>
  );
}

