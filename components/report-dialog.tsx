"use client";

import { useState } from "react";
import { Flag, CheckCircle2, X } from "lucide-react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { REPORT_CATEGORIES, type ReportCategory } from "@/lib/report-categories";
import type { Place } from "@/lib/places";
import { pharmacyDisplayName } from "@/lib/pharmacy-presentation";
import { track } from "@/lib/devcontrol";

export function ReportDialog({
  place,
  onClose,
}: {
  place: Place | null;
  onClose: () => void;
}) {
  const [category, setCategory] = useState<ReportCategory>("wrong-duty");
  const [note, setNote] = useState("");
  const [website, setWebsite] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [submittedId, setSubmittedId] = useState<string | null>(null);

  const resetAndClose = () => {
    setCategory("wrong-duty");
    setNote("");
    setWebsite("");
    setError("");
    setSubmittedId(null);
    onClose();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!place || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pharmacyId: place.id,
          pharmacyName: place.name,
          province: place.province || "Bilinmiyor",
          district: place.district,
          source: place.source,
          category,
          note: note.trim() || undefined,
          website,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok || !data.id) {
        throw new Error(data.error || "Bildirim gönderilemedi. Lütfen tekrar dene.");
      }
      setSubmittedId(data.id);
      track("pharmacy_error_reported", { category, province: place.province || "Bilinmiyor" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bildirim gönderilemedi.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={Boolean(place)} onOpenChange={(open) => !open && resetAndClose()}>
      <DialogContent className="report-dialog" showCloseButton={false}>
        <div className="panel-handle" aria-hidden="true" />
        <button className="panel-close" onClick={resetAndClose} aria-label="Kapat">
          <X size={20} />
        </button>
        <div className="location-panel-heading">
          <span>
            <Flag size={20} />
          </span>
          <div className="report-heading-copy">
            <DialogTitle>Hata bildir</DialogTitle>
            <DialogDescription>
              {place ? pharmacyDisplayName(place.name) : "Eczane bilgisi"} için düzeltme kaydı oluştur.
            </DialogDescription>
          </div>
        </div>

        {submittedId ? (
          <div className="report-success" role="status">
            <CheckCircle2 size={28} aria-hidden="true" />
            <p>
              <strong>Bildirimin alındı.</strong>
            </p>
            <p>
              Takip kodu: <code>{submittedId}</code>
            </p>
            <p className="report-note-muted">
              Bildirimler doğrulanmadan canlı verilere otomatik yansıtılmaz. Katkın için teşekkürler.
            </p>
            <button type="button" className="primary" onClick={resetAndClose}>
              Kapat
            </button>
          </div>
        ) : (
          <form className="report-form" onSubmit={(e) => void submit(e)}>
            <fieldset className="report-categories">
              <legend>Sorun türü</legend>
              {REPORT_CATEGORIES.map((item) => (
                <label key={item.id} className="report-radio">
                  <input
                    type="radio"
                    name="report-category"
                    value={item.id}
                    checked={category === item.id}
                    onChange={() => setCategory(item.id)}
                  />
                  <span>{item.label}</span>
                </label>
              ))}
            </fieldset>

            <label className="report-textarea-label">
              Ek açıklama (isteğe bağlı)
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={300}
                rows={3}
                placeholder="Örn. Kapıdaki nöbet listesinde farklı adres yazıyor. Kişisel veya sağlık bilgisi yazmayın."
              />
            </label>

            <input
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              style={{ position: "absolute", left: "-9999px", width: "1px", height: "1px" }}
            />

            {error && (
              <p className="location-panel-error" role="alert">
                {error}
              </p>
            )}

            <div className="report-actions">
              <button type="button" onClick={resetAndClose}>
                Vazgeç
              </button>
              <button type="submit" className="primary" disabled={submitting}>
                {submitting ? "Gönderiliyor…" : "Bildirimi gönder"}
              </button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
