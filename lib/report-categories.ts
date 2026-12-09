export const REPORT_CATEGORIES = [
  { id: "closed", label: "Eczane kapalı" },
  { id: "wrong-address", label: "Adres yanlış" },
  { id: "wrong-phone", label: "Telefon numarası yanlış" },
  { id: "wrong-location", label: "Harita konumu yanlış" },
  { id: "wrong-duty", label: "Nöbet bilgisi yanlış" },
  { id: "permanently-closed", label: "Eczane artık hizmet vermiyor" },
  { id: "other", label: "Diğer" },
] as const;

export type ReportCategory = (typeof REPORT_CATEGORIES)[number]["id"];
