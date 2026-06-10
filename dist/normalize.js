/**
 * Normalization layer.
 *
 * Geliştiricinin en kritik uyarısı: DutyHub'da status / priority / project-status
 * alanları serbest metin (constraint yok) ve istemciler farklı değerler yazmış.
 * Bu yüzden:
 *   - YAZARKEN: ana uygulamanın (mobil) kullandığı kanonik değerleri gönderiyoruz.
 *   - OKURKEN: tüm varyantları tolere edip tek bir kanonik forma indiriyoruz.
 */
const TASK_STATUS_READ = {
    // Yapılacak
    pending: "pending",
    todo: "pending",
    "to do": "pending",
    "": "pending",
    yapilacak: "pending",
    // Devam Ediyor
    in_progress: "in_progress",
    inprogress: "in_progress",
    "in progress": "in_progress",
    doing: "in_progress",
    // Tamamlandı
    completed: "completed",
    done: "completed",
    complete: "completed",
    finished: "completed",
};
export function normalizeTaskStatusForRead(raw) {
    const key = (raw ?? "").toString().trim().toLowerCase();
    return TASK_STATUS_READ[key] ?? "pending";
}
/** Kullanıcının verdiği serbest girdiyi (TR/EN) yazma için kanonik değere çevirir. */
export function normalizeTaskStatusForWrite(input) {
    const key = input.toString().trim().toLowerCase();
    const map = {
        ...TASK_STATUS_READ,
        "yapılacak": "pending",
        "devam ediyor": "in_progress",
        "devam_ediyor": "in_progress",
        "tamamlandı": "completed",
        "tamamlandi": "completed",
        "bitti": "completed",
    };
    return map[key] ?? "pending";
}
export const TASK_STATUS_LABEL_TR = {
    pending: "Yapılacak",
    in_progress: "Devam Ediyor",
    completed: "Tamamlandı",
};
export function normalizePriorityForWrite(input) {
    const key = (input ?? "medium").toString().trim().toLowerCase();
    const map = {
        low: "low", düşük: "low", dusuk: "low",
        medium: "medium", orta: "medium", normal: "medium",
        high: "high", yüksek: "high", yuksek: "high",
        urgent: "urgent", acil: "urgent", critical: "urgent",
    };
    return map[key] ?? "medium";
}
export function normalizePriorityForRead(raw) {
    return normalizePriorityForWrite(raw);
}
export function normalizeProjectStatusForWrite(input) {
    const key = (input ?? "Active").toString().trim().toLowerCase();
    const map = {
        active: "Active", aktif: "Active",
        "in_progress": "Active", "devam eden": "Active", "devam ediyor": "Active",
        "on hold": "On Hold", "on_hold": "On Hold", beklemede: "On Hold", hold: "On Hold",
        completed: "Completed", tamamlandı: "Completed", tamamlandi: "Completed", done: "Completed",
        planning: "Planning", planlama: "Planning", planned: "Planning",
    };
    return map[key] ?? "Active";
}
export function normalizeSprintStatusForWrite(input) {
    const key = (input ?? "planned").toString().trim().toLowerCase();
    const map = {
        planned: "planned", planlanan: "planned", planlama: "planned",
        active: "active", aktif: "active", "devam eden": "active",
        completed: "completed", tamamlandı: "completed", tamamlandi: "completed", done: "completed",
    };
    return map[key] ?? "planned";
}
/** Tarih girdisini ISO 8601 UTC'ye çevirir (backend UTC zorunlu). */
export function toUtcIso(input) {
    if (!input)
        return null;
    const s = input.toString().trim();
    if (!s)
        return null;
    // Sadece tarih verilmişse (YYYY-MM-DD) gün başına sabitle.
    if (/^\d{4}-\d{2}-\d{2}$/.test(s))
        return `${s}T00:00:00Z`;
    const d = new Date(s);
    if (isNaN(d.getTime()))
        return null;
    return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}
