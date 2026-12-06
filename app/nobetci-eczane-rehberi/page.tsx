import Link from "next/link";
import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import { siteOrigin, ogImage } from "@/lib/site-config";
import { cityGuides } from "@/lib/city-guides";
import { SiteFooter } from "@/components/site-footer";
import { SiteMark } from "@/components/site-mark";

export const metadata: Metadata = {
  title: "Nöbetçi Eczane Nasıl Bulunur?",
  description:
    "Konum izni, il ve ilçe seçimi, gerçek yol mesafesi, komşu il desteği ve telefonla teyit hakkında rehber.",
  alternates: { canonical: "/nobetci-eczane-rehberi" },
  openGraph: {
    images: [ogImage],
    url: siteOrigin + "/nobetci-eczane-rehberi",
    title: "Nöbetçi Eczane Nasıl Bulunur?",
    description: "Yakınındaki nöbetçi eczaneye kolayca ulaş.",
  },
};

const questions = [
  [
    "Yakınımdaki nöbetçi eczaneyi nasıl bulurum?",
    "Ana sayfada konumunu kullanmayı onayla. Tarayıcının konum izniyle bulunduğun bölge belirlenir; güncel listede bulunan eczaneler yakınlık sırasıyla gösterilir. Konum izni vermek istemiyorsan il ve ilçe seçebilirsin.",
  ],
  [
    "Komşu il veya ilçedeki eczaneleri de görebilir miyim?",
    "Evet. Konuma dayalı aramalarda (örneğin Tuzla–Gebze sınırında) idari sınırlarla kısıtlanmadan arama yarıçapı içindeki komşu il ve ilçelerin nöbetçi eczaneleri de birlikte değerlendirilir.",
  ],
  [
    "Mesafe ve süre bilgisi nasıl hesaplanır?",
    "Yol ağı servisi (OSRM / Google Routes) yanıt verdiğinde yakındaki aday eczaneler için gerçek yol mesafesi ve tahmini sürüş süresi hesaplanır. Yol servisi erişilemezse doğrusal mesafe açıkça “kuş uçuşu” etiketiyle gösterilir.",
  ],
  [
    "Haritada görünmeyen ama listede olan eczaneler neden var?",
    "Kaynağın verdiği koordinat eksikse veya il sınırları içinde doğrulanamıyorsa kullanıcıya yanlış konum göstermemek için pin haritaya eklenmez; ancak eczanenin adı, adresi ve telefonu listede eksiksiz sunulur.",
  ],
  [
    "Türkiye’deki bütün illerin nöbet listesi nasıl sağlanır?",
    "Veriler il eczacı odalarının ve belediyelerin kamuya açık resmî kaynakları ile yapılandırılmış veri sağlayıcılarından alınır. Sunucu erişiminin kısıtlı olduğu illerde ilgili resmî nöbet sayfasına doğrudan bağlantı sunulur. Canlı durum için Sistem Durumu sayfasına bakabilirsiniz.",
  ],
  [
    "Gitmeden önce eczaneyi aramalı mıyım?",
    "Evet. Nöbet listesinde yer almak, eczanenin o anda hizmet verdiğinin telefonla teyit edildiği anlamına gelmez. Gitmeden önce tek tıkla telefonla ulaşarak hizmet durumunu ve ilaç stok bilgisini sorabilirsiniz.",
  ],
];

const schema = {
  "@context": "https://schema.org",
  "@type": "WebPage",
  "@id": siteOrigin + "/nobetci-eczane-rehberi#webpage",
  url: siteOrigin + "/nobetci-eczane-rehberi",
  name: "Nöbetçi Eczane Nasıl Bulunur?",
  inLanguage: "tr-TR",
  isPartOf: { "@id": siteOrigin + "/#website" },
};

export default function Guide() {
  return (
    <>
      <header className="header">
        <SiteMark />
        <div className="header-actions">
          <Link className="legal-back" href="/">
            <ArrowLeft size={15} />
            Eczane bul
          </Link>
        </div>
      </header>
      <main className="legal-main">
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }} />
        <div className="legal-title">
          <span>ECZANE REHBERİ</span>
          <h1>Nöbetçi eczane nasıl bulunur?</h1>
          <p>Konumunu seç, doğrulanmış güncel listeyi incele ve eczaneye kolayca ulaş.</p>
        </div>
        <article className="legal-article guide-article">
          {questions.map(([title, text]) => (
            <section key={title}>
              <h2>{title}</h2>
              <p>{text}</p>
            </section>
          ))}
          <section className="guide-city-links">
            <h2>Şehir seçerek nöbetçi eczane ara</h2>
            <p>
              81 il için ilçe ve resmî kaynak sayfalarını inceleyin. Güncel erişim durumunu{" "}
              <Link href="/status">Sistem durumu</Link> sayfasından görebilirsiniz.
            </p>
            <nav aria-label="Şehir bazlı nöbetçi eczane sayfaları">
              {cityGuides.map((city) => (
                <Link key={city.slug} href={`/nobetci-eczane/${city.slug}`}>
                  {city.name}
                </Link>
              ))}
            </nav>
          </section>
          <Link className="primary" href="/">
            Yakınımdaki eczaneleri bul
          </Link>
        </article>
      </main>
      <SiteFooter />
    </>
  );
}
