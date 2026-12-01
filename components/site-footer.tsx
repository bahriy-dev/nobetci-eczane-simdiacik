import Link from "next/link";
import { legalLinks } from "@/lib/legal-content";

// Callers still pass navigation handlers; the footer stays minimal and ignores them.
type Props = { sourceUrl?: string; onDiscover?: () => void; onMap?: () => void; onLocation?: () => void; onHelp?: () => void };
export function SiteFooter({ sourceUrl = "https://teb.org.tr/odalar" }: Props) {
 return <footer className="simple-footer">
  <p className="simple-footer-note">Gitmeden önce telefonla teyit et. Acil durumlarda 112.</p>
  <nav className="simple-footer-links" aria-label="Site bilgileri">
   <Link href="/nobetci-eczane-rehberi">Nasıl çalışır?</Link>
   <Link href="/veri-kaynaklari">Veri kaynakları</Link>
   <a href={sourceUrl} target="_blank" rel="noreferrer">Resmî kaynak</a>
   {legalLinks.map(link => <Link key={link.href} href={link.href}>{link.label}</Link>)}
  </nav>
 </footer>;
}
