# Şimdi Açık

Yakınındaki nöbetçi eczaneyi bulmak, resmî nöbet kaynağını görmek, telefonla teyit etmek ve yol tarifi almak için Türkiye odaklı, mobil uyumlu uygulama.

## Özellikler

- **81 İl & İlçe Desteği:** TurkiyeAPI v2 + yerel statik yedek (`lib/regions-fallback.ts`) ile kesintisiz il/ilçe seçimi; Türkçe karakter ve yaygın il takma ad normalizasyonu (`lib/province-bounds.ts`).
- **Koordinatsız Kayıtlarda Sıfır Veri Kaybı:** Kaynaktan gelen veya geocoder ile çözümlenen koordinatlar il sınırlarıyla doğrulanır. Koordinatı eksik veya geçersiz olan eczaneler haritada pinlenmez ancak adı, adresi, il/ilçe ve telefonuyla listede tutulur; mesafeleri asla tahmin edilmez.
- **Gerçek Yol Mesafesi & Süresi + Komşu İl Desteği:** Konum bazlı yakınlık aramalarında (`scope=nearby`) komşu illerdeki sınır eczaneleri de (ör. Tuzla–Gebze) değerlendirilir (`lib/providers/index.ts`). Aday eczaneler için OSRM / Google Routes ile gerçek sürüş mesafesi ve süresi hesaplanır (`lib/routing.ts`); servis erişilemezse doğrusal mesafe açıkça “kuş uçuşu” olarak etiketlenir.
- **Veri Güncelliği ve Nöbet Saatleri:** `fetchedAt`, `sourceUpdatedAt` (yalnızca kaynak veriyorsa), `verifiedAt`, `dutyStartsAt`, `dutyEndsAt` ve `expiresAt` alanları birbirinden ayrılır (`lib/places.ts`, `lib/duty-day.ts`). Tüm tarih/saat hesaplamaları `Europe/Istanbul` zaman diliminde yürütülür; gece yarısını aşan nöbetler sabah devrine kadar geçerli sayılır.
- **Hata Bildirimi & Canlı Durum Sayfası:** Her eczane kartı/detayı üzerinden yapılandırılmış 7 kategorili hata bildirimi (`/api/reports`), 81 ilin canlı kapsam ve veri bütünlüğü metriklerini gösteren herkese açık `/status` (`/api/status`) sayfası.
- **Dayanıklılık & İzleme:** Üstel backoff + jitter retry, circuit breaker, request deduplication (`lib/source-request.ts`), yapılandırılmış JSON loglama (`lib/logger.ts`), veri bütünlüğü denetimi (`lib/integrity-monitor.ts`) ve DevControl / Telegram uyarı entegrasyonu (`lib/monitoring.ts`).

## Veri kaynakları ve öncelik sırası

Veri sağlayıcı seçimi il bazında aşağıdaki sırayla çalışır (`lib/providers/pharmacies.ts`):

1. **Lisanslı Birincil API (`ECZANELER_API_KEY`):** Tanımlıysa `https://api.eczaneler.org/api/v2` (`X-Api-Key` başlığı) 81 il için denenir.
2. **Resmî İl Eczacı Odası ve Belediye Kaynakları:**
   - **Ankara & Kırıkkale:** Ankara Eczacı Odası (`aeo.org.tr/getPharmacies/YYYY-MM-DD`).
   - **İzmir:** İzmir Büyükşehir Belediyesi (`openapi.izmir.bel.tr/api/ibb/nobetcieczaneler`); boş veya hatalıysa İzmir Eczacı Odası sayfası.
   - **Kayseri:** Kayseri Büyükşehir Belediyesi CBS nöbet sayfası + harita işlemi; ağ/biçim hatasında belediyenin `acikveri.kayseri.bel.tr` HTTPS açık veri kaynağı.
   - **Samsun & Sinop:** Samsun Eczacı Odası resmî nöbet sayfası (`Son güncelleme` zamanı ayrıştırılır).
   - **Gaziantep & Kilis:** Gaziantep Eczacı Odası JSON beslemesi (hatalı Kilis koordinatları adres çözümleme ile düzeltilir).
   - **Şanlıurfa, Giresun, Konya, Karaman, Edirne, Rize, Malatya, Uşak, Tokat, Ordu ve diğer oda sayfaları (`lib/providers/chamber-pages.ts`):** Halka açık oda sayfaları. Bir oda sayfası `403`/`429` ile sunucu erişimini reddederse kısıtlama kesinlikle aşılmaz; sayfa 30 dakika soğumaya alınır ve kullanıcıya resmî nöbet listesi bağlantısı gösterilir.
3. **Üçüncü Taraf Yedek (`ECZANEAPI_KEY`):** Resmî kaynağı sunucu erişimine kapalı veya reddeden iller için (varsayılan: `İstanbul, Yalova, Amasya, Ordu`; `ECZANEAPI_PROVINCES` ile genişletilebilir) günlük tek istek + disk önbelleği ile [EczaneAPI](https://eczaneapi.com) kullanılır. Kayıt kaynağı arayüzde açıkça **üçüncü taraf sağlayıcı** olarak işaretlenir ve resmî oda sayfası bağlantısı da sunulur.
4. **Otomatik Erişim Sağlanamayan İller:** TEB rehberi ve doğrulanmış ilçe resmî sayfaları (`lib/official-lists.ts`, `lib/pharmacy-sources.ts`) sunulur. Genel eczane kayıtları nöbetçi eczane olarak gösterilmez.

> **Önemli Şeffaflık Notu:** İstanbul, Yalova, Amasya ve Ordu için resmî oda siteleri sunucudan otomatik okumaya kapalıdır; canlı ortamda `ECZANEAPI_KEY` tanımlıysa veriler **EczaneAPI** üzerinden gelir ve kartlarda/il sayfalarında üçüncü taraf sağlayıcı olduğu açıkça belirtilir. Anahtar yoksa yalnızca resmî sayfaya yönlendirilir.

## Yerel çalıştırma ve test

Node.js 22.13+ ve npm gerekir. İsteğe bağlı ortam değişkenleri için `.env.example` dosyasına bakın.

```sh
npm ci
npm run dev
```

Doğrulama komutları:

```sh
npm run lint
npx tsc --noEmit
npm test
npm run build:railway
```

81 il canlı kapsam denetimi:

```sh
npm run audit:coverage
```

## Mimari ve Uç Noktalar

- **Arayüz:** React 19 + Next.js App Router + Tailwind + Leaflet (dinamik import).
- **API Rotaları:**
  - `GET /api/places` — Nöbetçi eczane arama (komşu il + yol ağı mesafesi + veri bütünlüğü raporu).
  - `GET /api/location` — Nominatim öncelikli konum ve adres çözümleme.
  - `GET /api/regions` — TurkiyeAPI v2 + yerel statik 81 il/ilçe yedeği.
  - `POST/GET /api/reports` — 7 kategorili eczane hata bildirimi ve takip kodu.
  - `GET /api/status` & `/status` — 81 il canlı kapsam, API başarı oranı, güncellik ve veri bütünlüğü panosu.
  - `GET /api/health` — Hafif sağlık kontrolü (`?detail=1` ile DevControl/izleme özeti ve ön-çekim durumu).
  - `GET/POST /api/cron/prefetch` — Arka plan ön-çekim durumu / elle tetikleme (anahtarlı).

## Zamanlanmış ön-çekim

Üretimde her gece 00:35'te (Türkiye saati) ve sonra 3 saatte bir 81 ilin nöbet listesi arka planda bir kez çekilip önbelleğe alınır (`lib/prefetch.ts`, `instrumentation.ts`). Ayrıntılar ve ayarlar: `docs/OPERATIONS.md`.

## Railway dağıtımı

Depoda `railway.json` bulunur (`npm run build:railway` / `npm run start:railway`, sağlık kontrolü `/api/health`). Üretim ortamında `ECZANELER_API_KEY` / `ECZANEAPI_KEY` ve isteğe bağlı `DEVCONTROL_ALERT_WEBHOOK`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` değişkenleri Railway Variables üzerinden tanımlanmalıdır.
