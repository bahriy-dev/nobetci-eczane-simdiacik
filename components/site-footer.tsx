import Link from "next/link";
import { Phone } from "lucide-react";
import { cityGuides } from "@/lib/city-guides";

const mainLinks = [
 { href: "/nobetci-eczane-rehberi", label: "Nasıl çalışır?" },
 { href: "/veri-kaynaklari", label: "Veri kaynakları" },
 { href: "/iletisim", label: "İletişim" },
];
const legalShort = [
 { href: "/kvkk", label: "KVKK" },
 { href: "/gizlilik", label: "Gizlilik" },
 { href: "/cerez-politikasi", label: "Çerezler" },
 { href: "/kullanim-kosullari", label: "Koşullar" },
];

export function SiteFooter() {
 return <footer className="simple-footer">
  <p className="simple-footer-note"><Phone size={12} aria-hidden="true" /> Gitmeden önce ara · Acil durumda <a href="tel:112">112</a></p>
  <nav className="simple-footer-cities" aria-label="İllere göre nöbetçi eczaneler">
   <h2>İllere göre nöbetçi eczaneler</h2>
   <ul>
    {cityGuides.map(city => <li key={city.slug}><Link href={`/nobetci-eczane/${city.slug}`} prefetch={false}>{city.name} nöbetçi eczane</Link></li>)}
   </ul>
  </nav>
  <nav className="simple-footer-main" aria-label="Site bağlantıları">
   {mainLinks.map(link => <Link key={link.href} href={link.href}>{link.label}</Link>)}
  </nav>
  <nav className="simple-footer-legal" aria-label="Yasal bilgiler">
   {legalShort.map(link => <Link key={link.href} href={link.href}>{link.label}</Link>)}
   <span>© Şimdi Açık</span>
  </nav>
 </footer>;
}
