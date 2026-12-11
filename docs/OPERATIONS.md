# Şimdi Açık — işletim ve geri dönüş

## Kaynak durumu

`npm run monitor:sources`, desteklenen dokuz ilin sabit il merkezi koordinatlarında küçük bir alanı sorgular. Kullanıcı konumu kullanılmaz. Kontrol HTTP durumu, yanıt tarihi, kayıtların gelecekteki geçerlilik süresi ve gecikmeyi raporlar. Geçerli boş yanıt hata değildir. `.github/workflows/source-monitor.yml` görevi altı saatte bir ve manuel tetikleme ile çalışır. Başarısız bir kaynak kontrolü, kaydın doğru veya yanlış olduğunu fiziksel olarak kanıtlamaz.

## Arka plan ön-çekim (zamanlanmış görev)

Üretim sunucusu açılırken `instrumentation.ts` zamanlayıcıyı başlatır (`lib/prefetch.ts`). Varsayılan plan: her gece **00:35** (Europe/Istanbul), ardından 3 saatte bir (00:35, 03:35, … 21:35); ayrıca her deploy'dan 90 sn sonra bir kez. Her çalışmada 81 il normal sağlayıcı zinciriyle bir kez sorgulanır; EczaneAPI günlük disk önbelleği, oda sayfası/geocode önbellekleri ve `/status` bütünlük durumu dolar. 00:00 yerine 00:35 seçildi: EczaneAPI yeni günü 00:00'da yayımlar, önbellek 00:30'da devreder.

- Ayarlar: `PREFETCH_START` (SS:DD), `PREFETCH_INTERVAL_HOURS` (1–24), `PREFETCH_DISABLED=1`.
- Durum: `GET /api/health?detail=1` → `prefetch` alanı (sonraki çalışma, son çalışma özeti).
- Elle tetikleme: `POST /api/cron/prefetch` + `Authorization: Bearer <PREFETCH_TOKEN veya REPORTS_ADMIN_TOKEN>`; anahtar tanımlı değilse uç 404 döner.
- Sunucuyu 403/429 ile reddeden oda siteleri **site (host) bazında, bir sonraki sabit pencereye kadar** (Türkiye saatiyle 09:15 veya 18:15; en az bir saat sonra, site Retry-After ile daha geç diyorsa o zaman) duraklatılır: reddeden bir siteye günde en fazla iki kez sorulur, aynı sitenin diğer sayfaları (Ordu'nun 19 ilçe listesi, Erzurum'un beş ili) da beklenir. İstekler her zaman `SimdiAcik/1.0` adıyla kendini tanıtır; ön-çekim reddi aşmaya çalışmaz (tarayıcı taklidi, vekil sunucu, IP değiştirme yok). Bu iller `ECZANEAPI_PROVINCES=*` ile EczaneAPI yedeğine düşer.
- Her ret bir kez `chamber_refusal` olarak kaydedilir: sitenin cevabındaki sunucu adı, tanınan bir filtre (Cloudflare, Sucuri, Imperva…), Retry-After ve sayfa başlığı. Bu kayıt, reddin bilinçli bir engel mi yoksa sıklık sınırı mı olduğunu ayırmaya yarar.
- Duraklatmalar, sayfa önbelleği, EczaneAPI kotası ve istek sırası, Nominatim sırası ve kaynak devre kesicileri süreç başına tektir (`lib/shared-state.ts`, `globalThis` üzerinde). Next.js ön-çekimi (instrumentation) ve /status ile API rotalarını ayrı modül kopyalarıyla yüklediği için, bu durum modül içinde tutulursa aynı siteye iki kez sorulur.
- Sunucu bir ilin listesini okuyamadığında ziyaretçiye, sunucunun o ili okuduğu resmî nöbet sayfası (`lib/chamber-duty-pages.ts`) doğrudan açılır; odanın ana sayfasına gönderilmez. Liste ziyaretçinin kendi tarayıcısında, sitenin herkese açık sayfası olarak açılır.

## EczaneAPI kotası

EczaneAPI belgelerine göre `429` "aylık istek kotası doldu" demektir; kısa süreli bir sınır değildir.

- İlk 429'da sağlayıcının tamamı (tek il değil) en az 6 saat duraklatılır; bu durum `.cache/eczaneapi/_quota.json` dosyasında tutulur, deploy veya yeniden başlatma kotayı yeniden harcamaz.
- İstekler tek tek ve aralarında 0,5 sn ile gider; paralel ön-çekim aynı anda istek yağdırmaz.
- Bir yanıt dün, bugün ve yarının listesini içerir. Dünkü kayıtlı yanıtta bugünün listesi varsa yeni istek gönderilmez; bir il genelde iki günde bir istek harcar.
- Bugünün listesi olmayan yanıt (sağlayıcı geç yayımladıysa) en fazla 6 saatte bir yeniden istenir (önceden saatte bir).
- `ECZANEAPI_DAILY_LIMIT` (isteğe bağlı): günlük üst sınır. Planın aylık kotasını 30'a bölerek ayarla.
- Durum: `GET /api/health?detail=1` → `eczaneApi` alanı (`pausedUntil`, `usedToday`, `dailyLimit`).
- Planı yükselttikten sonra duraklatmayı beklemeden kaldırmak için volume'deki `_quota.json` silinebilir.

## Kalıcı disk

Railway'de `/app/.cache` bir volume'dür: EczaneAPI önbelleği ve kota durumu (`.cache/eczaneapi`) ve hata bildirimleri (`.cache/reports/reports.jsonl`) deploy ve yeniden başlatmalarda korunur.

## Bozuk veri sağlayıcısı

Kaynağa erişilemiyorsa, veri şeması/tarih doğrulanamıyorsa veya nöbet geçerliliği biterse kayıtlar açıkmış gibi korunmaz. Kullanıcı tekrar deneyebilir veya doğru ilin resmî eczacı odası bağlantısını açabilir. TLS denetimini kapatmak, captcha atlatmak, geçmiş günü bugünün verisi gibi sunmak ve sahte kayıt üretmek çözüm değildir.

## Kalite kapısı

`npm test`, `npm run build:railway` ve TypeScript/ESLint kontrolü dağıtımdan önce çalıştırılır. `.github/workflows/quality.yml` ana dal ve PR için fixture testlerini ve üretim derlemesini çalıştırır. Canlı kaynak kontrolü bu testlerden ayrıdır; testler harici kaynaklara bağımlı değildir. Railway'de **Wait for CI** açık tutulmalıdır.

## Geri dönüş

1. Railway → simdiacik → Deployments bölümünde önceki başarılı sürümü seç.
2. Deployment actions → Rollback ile önceki çalışan sürümü geri getir; yanlış sürümü silme.
3. `/api/health` yanıtındaki commit kimliğini, ana sayfayı ve `/api/places` yanıtını kontrol et.
4. Sorun yalnızca bir upstream kaynağı etkiliyorsa eski nöbet kayıtlarını geri getirme; resmî liste alternatifini koru.

Bu çalışma öncesindeki başarılı uygulama sürümü: `9905669c1b13eb5a9b1876063563ce52f1175241`.

## DNS ve www

Alan adı Railway → Workspace → Domains → simdiacik.com üzerinden yönetilir. Yetkili nameserver adlarının `name.com` ile bitmesi, alan adının Railway'deki DNS yönetiminden ayrı olduğu anlamına gelmez. `www` CNAME ve `_railway-verify.www` TXT kayıtları Railway alan adı ekleme sırasında oluştu. Edge Rules kuralı yalnızca `Host is www.simdiacik.com` için `simdiacik.com` hedefine 301 gönderir; yol ve sorgu korunur. Ana domain aynı kurala eşleşmez.

## Harita kapasitesi

Varsayılan harita döşemesi OSMF'nin HTTPS standart hizmetidir. Tarayıcı önbelleği/Referer ve görünür atıf korunur; offline tile ve toplu indirme yapılmaz. Bu hizmet sınırsız kapasite veya SLA sağlamaz. Trafik büyürse lisansı/kapasitesi uygun bir sağlayıcı veya kendi altyapısı seçilmeli:

- `NEXT_PUBLIC_MAP_TILE_URL`: HTTPS `{z}/{x}/{y}` şablonu.
- `NEXT_PUBLIC_MAP_TILE_CREDIT`: görünür kaynak adı.
- `NEXT_PUBLIC_MAP_TILE_CREDIT_URL`: HTTPS lisans/atıf bağlantısı.

Bu değerler istemciye açıktır; gizli anahtar konulmaz. Değişiklik yeni build gerektirir. Özel sağlayıcı atıf bilgisi zorunludur; geçersiz ayar liste alternatifini bozmadan haritayı durdurur.

[OSMF Tile Usage Policy](https://operations.osmfoundation.org/policies/tiles/) ve [Railway domain yönetimi](https://docs.railway.com/networking/domains/railway-domains).

## Saklama ve gizlilik

- GPS kaydı: cihazın yerel depolamasında en fazla 24 saat; izin reddinde temizlenir.
- Hatırlanması seçilen il/ilçe: cihazda en fazla 30 gün.
- Kayıtlı konumu sil düğmesi iki kaydı da kaldırır.
- Arama geçmişi için kalıcı uygulama veritabanı yoktur. URL filtresi tarayıcı geçmişinde bulunabilir; bu özellik yeni GPS koordinatı eklemez.
- Analitik etiketler izin verilmeden yüklenmez. İzin geri çekildiğinde bilinen GA çerezleri kaldırılır ve etiketlerin kaldırılması için sayfa yenilenir.
- İstek limiti process-local'dir. Birden çok kopyaya geçişte ortak edge veya Redis limiti gerekir. Hassas koordinatlar uygulama hata loglarına yazılmaz; barındırma sağlayıcısının erişim kayıtları ayrıca değerlendirilmelidir.

## Dışarıdan tamamlanması gerekenler

KVKK işletmeci kimliği/başvuru adresi, kurum kaynaklarının ticari yeniden yayınlama hakkı, gerçek cihaz/ekran okuyucu testleri ve trafik kapasitesi kodun başarılı derlenmesiyle doğrulanmış sayılmaz. Kabul raporunda bunlar açıkça ayrılmıştır.

Client request deadlines use basic AbortController and timers, avoiding AbortSignal.any (introduced in Safari 17.4). Automated checks cover cancellation and timeout cleanup; physical old-iPhone validation remains pending.
