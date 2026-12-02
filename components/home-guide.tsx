import Link from "next/link";
import { cityGuides } from "@/lib/city-guides";
import { getDistrictGuide } from "@/lib/district-guides";

/**
 * Text under the start screen of the home page. The search itself needs the visitor's location, so without
 * this the most linked page of the site had almost no words for "nöbetçi eczane" searches. Static, server
 * rendered with the page; it links into the province and district guides.
 */
const POPULAR_CITIES = ["İstanbul", "Ankara", "İzmir", "Bursa", "Antalya", "Adana", "Konya", "Gaziantep", "Kocaeli", "Mersin", "Kayseri", "Diyarbakır", "Şanlıurfa", "Samsun", "Eskişehir", "Denizli"];
const POPULAR_DISTRICTS: [string, string][] = [
  ["istanbul", "kadikoy"], ["istanbul", "uskudar"], ["istanbul", "esenyurt"], ["istanbul", "bakirkoy"], ["istanbul", "besiktas"], ["istanbul", "sisli"],
  ["ankara", "cankaya"], ["ankara", "kecioren"], ["ankara", "yenimahalle"], ["izmir", "bornova"], ["izmir", "karsiyaka"], ["izmir", "buca"],
  ["bursa", "osmangazi"], ["bursa", "nilufer"], ["antalya", "muratpasa"], ["antalya", "kepez"], ["adana", "seyhan"], ["konya", "selcuklu"],
];

export const HOME_FAQ = [
  {
    q: "Nöbetçi eczane nedir?",
    a: "Nöbetçi eczane, diğer eczaneler kapalıyken (akşamları, geceleri, pazar ve resmî tatil günlerinde) hizmet vermesi için eczacı odası tarafından sırayla görevlendirilen eczanedir.",
  },
  {
    q: "Nöbetçi eczaneler saat kaçta açılır, kaça kadar açıktır?",
    a: "Nöbet genellikle eczanelerin kapandığı akşam saatinde başlar ve ertesi sabah 08:30–09:00 civarında biter; pazar ve tatil günlerinde gün boyu sürer. Saatler ile ve eczacı odasına göre değişebilir. Şimdi Açık, kaynak bitiş saatini verdiyse her eczanenin altında gösterir.",
  },
  {
    q: "En yakın nöbetçi eczaneyi nasıl bulurum?",
    a: "Yukarıdaki “Konumumu kullan” düğmesine bas ya da il ve ilçeni seç. Şimdi Açık o günkü resmî nöbet listesinden sana en yakın eczaneleri mesafeye göre sıralar; telefonla arayabilir ve yol tarifi alabilirsin.",
  },
  {
    q: "Nöbet listesi güncel mi?",
    a: "Listeler eczacı odaları ve belediyelerin yayımladığı resmî kaynaklardan alınır ve kısa aralıklarla yenilenir. Tarihi bugüne ait olmayan liste gösterilmez. Nöbet değişikliği olabileceği için gitmeden önce eczaneyi telefonla aramanı öneririz.",
  },
  {
    q: "Nöbetçi eczaneden reçeteli ilaç alabilir miyim?",
    a: "Evet. Nöbetçi eczane normal çalışma saatlerindeki gibi reçeteli ve reçetesiz ilaç verir. Acil bir sağlık durumunda eczane yerine 112’yi ara.",
  },
];

export function HomeGuide() {
  const cities = POPULAR_CITIES.map((name) => cityGuides.find((c) => c.name === name)).filter((c) => c !== undefined);
  const districts = POPULAR_DISTRICTS.map(([city, slug]) => getDistrictGuide(city, slug)).filter((d) => d !== undefined);
  const cityName = (slug: string) => cityGuides.find((c) => c.slug === slug)?.name ?? "";
  const faqLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: HOME_FAQ.map((item) => ({ "@type": "Question", name: item.q, acceptedAnswer: { "@type": "Answer", text: item.a } })),
  };
  return (
    <section className="home-guide" aria-labelledby="home-guide-title">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqLd).replace(/</g, "\\u003c") }} />
      <h2 id="home-guide-title">Bugün nöbetçi eczaneler: il ve ilçe listeleri</h2>
      <p>
        Şimdi Açık, 81 ilde eczacı odalarının ve belediyelerin yayımladığı günlük nöbet listelerini tek yerde toplar. Bulunduğun
        yere en yakın açık eczaneyi haritada görür, adresini ve telefonunu öğrenir, tek dokunuşla yol tarifi alırsın.
      </p>
      <h3>Popüler illerde nöbetçi eczaneler</h3>
      <ul className="home-guide-links">
        {cities.map((city) => (
          <li key={city.slug}><Link href={`/nobetci-eczane/${city.slug}`} prefetch={false}>{city.name} nöbetçi eczane</Link></li>
        ))}
      </ul>
      <h3>Popüler ilçeler</h3>
      <ul className="home-guide-links">
        {districts.map((d) => (
          <li key={d.city + d.slug}><Link href={`/nobetci-eczane/${d.city}/${d.slug}`} prefetch={false}>{cityName(d.city)} {d.name} nöbetçi eczane</Link></li>
        ))}
      </ul>
      <h2>Nöbetçi eczane hakkında sık sorulanlar</h2>
      <div className="city-faq-list">
        {HOME_FAQ.map((item) => (
          <div key={item.q} className="city-faq-item"><h3>{item.q}</h3><p>{item.a}</p></div>
        ))}
      </div>
    </section>
  );
}
