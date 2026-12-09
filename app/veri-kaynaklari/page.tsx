import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { SiteMark } from "@/components/site-mark";
import { SiteFooter } from "@/components/site-footer";
import { siteOrigin, ogImage } from "@/lib/site-config";

const title = "Nöbetçi Eczane Veri Kaynakları ve Güncellik";
const description =
  "Şimdi Açık nöbetçi eczane bilgilerini nasıl sunar? Veri kaynakları, son kontrol zamanı, kaynak güncelleme zamanı, konum doğrulama ve hata bildirimi.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/veri-kaynaklari" },
  openGraph: { title, description, url: siteOrigin + "/veri-kaynaklari", images: [ogImage] },
  twitter: { title, description },
};

export default function SourcesPage() {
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
        <div className="legal-title">
          <span>VERİ VE GÜNCELLİK</span>
          <h1>Nöbetçi eczane bilgileri nereden geliyor?</h1>
          <p>Kaynağı, kaynak türünü, kontrol zamanını ve bilginin sınırlarını açıkça gösteriyoruz.</p>
        </div>
        <article className="legal-article guide-article">
          <section>
            <h2>Kaynaklar ve kaynak türü şeffaflığı</h2>
            <p>
              Şimdi Açık; il eczacı odalarının ve belediyelerin yayımladığı resmî nöbet listeleri ile yapılandırılmış
              üçüncü taraf veri sağlayıcılarından (ör. lisanslı Eczaneler.org API veya yapılandırılmışsa İstanbul,
              Yalova, Amasya ve Ordu için EczaneAPI) yararlanır. Her eczane kaydında bilginin resmî kaynaktan mı
              yoksa üçüncü taraf sağlayıcıdan mı geldiği açıkça belirtilir; üçüncü taraf veriler resmî oda verisi
              gibi sunulmaz.
            </p>
            <p>
              Resmî listeyi doğrudan kontrol etmek için şehir sayfasındaki kaynak bağlantısını veya{" "}
              <a href="https://www.teb.org.tr/odalar" target="_blank" rel="noreferrer">
                Türk Eczacıları Birliği eczacı odaları dizinini
              </a>{" "}
              kullanabilirsiniz. 81 ilin anlık kapsamını <Link href="/status">Sistem durumu</Link> sayfasından
              takip edebilirsiniz.
            </p>
          </section>
          <section>
            <h2>Son kontrol ve kaynak güncellemesi farkı</h2>
            <p>
              <strong>Son kontrol zamanı</strong>, sunucumuzun ilgili kaynaktan veriyi en son ne zaman çektiğini
              gösterir. <strong>Kaynak güncellemesi</strong> ise yalnızca veri kaynağının kendisi bir güncelleme saati
              bildirdiğinde gösterilir ve hiçbir zaman tahmin edilmez. Nöbet başlangıç ve bitiş saatleri yalnızca
              kaynakta açıkça varsa gösterilir; bilinmeyen saatler için eczane kesin açık olarak işaretlenmez.
            </p>
          </section>
          <section>
            <h2>Gece yarısından sonra ve nöbet devrinde</h2>
            <p>
              Türkiye’de nöbet listeleri sabah devrinden (08:00–09:00) ertesi sabaha kadar devam eder. Saat 00:00’ı
              geçse bile bir önceki gün başlayan nöbet sabah devrine kadar geçerlidir; tüm tarih ve saat hesaplamaları
              <code>Europe/Istanbul</code> saat diliminde yapılır.
            </p>
          </section>
          <section>
            <h2>Koordinatı doğrulanamayan eczaneler ve mesafe</h2>
            <p>
              Kaynaktan gelen veya adres çözümlemesinden elde edilen koordinatlar il sınırlarıyla doğrulanır.
              Koordinatı bulunamayan veya hatalı olan eczaneler listeden silinmez; haritada pin olarak gösterilmeden
              ad, adres, il, ilçe ve telefon bilgileriyle listede tutulur ve mesafeleri tahmin edilmez.
            </p>
            <p>
              Yakınlık aramalarında komşu il ve ilçelerdeki nöbetçi eczaneler de arama yarıçapı içinde
              değerlendirilir. Yol ağı servisi erişilebildiğinde gerçek sürüş mesafesi ve süresi gösterilir; erişim
              olmadığında mesafe açıkça “kuş uçuşu” olarak etiketlenir.
            </p>
          </section>
          <section>
            <h2>Yanlış bilgi nasıl bildirilir?</h2>
            <p>
              Her eczane kartındaki ve detay penceresindeki <strong>Hata bildir</strong> düğmesiyle kapalı eczane,
              yanlış adres, telefon, konum veya nöbet bilgisini takip koduyla bildirebilirsiniz. Bildirimler
              doğrulanmadan canlı verilere otomatik olarak uygulanmaz.
            </p>
          </section>
          <section>
            <h2>Şehir seçerek devam edin</h2>
            <p>
              <Link href="/nobetci-eczane-rehberi">81 il için nöbetçi eczane rehberi</Link> üzerinden bulunduğunuz
              şehrin kaynağını ve mevcut listesini inceleyin.
            </p>
          </section>
        </article>
      </main>
      <SiteFooter />
    </>
  );
}
