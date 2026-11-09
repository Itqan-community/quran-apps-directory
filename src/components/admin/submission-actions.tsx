"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  CheckCircle2,
  Eye,
  Globe,
  Loader2,
  MessageCircleQuestion,
  Search,
  SendHorizontal,
  X,
  XCircle,
} from "lucide-react";
import {
  approveSubmission,
  markSubmissionPublished,
  markUnderReview,
  rejectSubmission,
  requestInfo,
  saveAdminNotes,
  type ReviewResult,
} from "@/lib/actions/admin-submissions";
import type { LinkableAppOption } from "@/lib/repo/admin";

const CONFIRM_APPROVE = "سيتم إنشاء التطبيق ونشره في الدليل.هل تريد المتابعة؟";

type OkResult = Extract<ReviewResult, { ok: true }>;

function ErrorAlert({ message, onClose }: { message: string; onClose: () => void }) {
  return (
    <div
      role="alert"
      className="flex items-start justify-between gap-3 rounded-app border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700"
    >
      <span>{message}</span>
      <button
        type="button"
        onClick={onClose}
        aria-label="إغلاق التنبيه"
        className="shrink-0 font-bold leading-none text-red-700 hover:text-red-900"
      >
        ×
      </button>
    </div>
  );
}

const btnApprove =
  "inline-flex items-center gap-1.5 rounded-app bg-green-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-green-700 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
const inputCls =
  "w-full rounded-app border border-border bg-surface px-3 py-2 text-sm text-text disabled:opacity-50 transition focus:outline-none focus:ring-2 focus:ring-primary/25";
const btnPrimary =
  "inline-flex items-center justify-center gap-1.5 rounded-app bg-primary px-4 py-2 text-sm font-bold text-white transition hover:bg-primary-hover disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
const btnGhost =
  "inline-flex items-center gap-1.5 rounded-app border border-border bg-surface px-3 py-1.5 text-sm text-text transition hover:bg-primary/10 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

/** Sticky top action bar for one submission: buttons render per the CURRENT status
 * (old admin visibility rules); reject/info-request/published expand inline forms. */
export default function SubmissionActions({
  submissionId,
  status,
  hasCreatedApp,
  linkableApps,
}: {
  submissionId: number;
  status: string;
  hasCreatedApp: boolean;
  linkableApps: LinkableAppOption[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openForm, setOpenForm] = useState<"reject" | "info" | "publish" | null>(null);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");
  const [selectedApp, setSelectedApp] = useState<LinkableAppOption | null>(null);

  // Old admin visibility rules (binding).
  const canApprove =
    ["pending", "under_review", "info_requested"].includes(status) && !hasCreatedApp;
  const canReject =
    !["approved", "published", "rejected"].includes(status);
  const canRequestInfo = ["pending", "under_review"].includes(status);
  const canUnderReview = status === "pending";
  const canMarkPublished =
    ["pending", "under_review", "info_requested"].includes(status) && !hasCreatedApp;
  const anyButton =
    canApprove || canReject || canRequestInfo || canUnderReview || canMarkPublished;

  async function run(action: () => Promise<ReviewResult>, after?: (result: OkResult) => void) {
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      if (result.ok) {
        setOpenForm(null);
        setSelectedApp(null);
        if (after) after(result);
        else router.refresh();
      } else {
        setError(result.message);
      }
    } catch {
      // Server actions reject only on unexpected failures (the domain errors come back as ReviewResult).
      setError("حدث خطأ غير متوقع. حاول مرة أخرى.");
    } finally {
      setBusy(false);
    }
  }

  function toggleForm(kind: "reject" | "info" | "publish") {
    setError(null);
    setOpenForm((cur) => (cur === kind ? null : kind));
    setSelectedApp(null);
  }

  return (
    <div className="sticky top-2 z-10 rounded-app bg-card p-4 shadow-app">
      <div className="flex flex-wrap items-center gap-2">
        <span className="me-2 inline-flex items-center gap-1 text-xs font-bold text-text-secondary">
          <Check aria-hidden className="size-3.5" />
          الإجراءات:
        </span>
        {canApprove && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (!window.confirm(CONFIRM_APPROVE)) return;
              void run(
                () => approveSubmission(submissionId),
                (result) => {
                  if (result.appId) router.push(`/admin/apps/${result.appId}`);
                  else router.refresh();
                }
              );
            }}
            className={btnApprove}
          >
            <CheckCircle2 aria-hidden className="size-4" />
            موافقة
          </button>
        )}
        {canUnderReview && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(() => markUnderReview(submissionId))}
            className={btnGhost}
          >
            <Eye aria-hidden className="size-4" />
            قيد المراجعة
          </button>
        )}
        {canRequestInfo && (
          <button
            type="button"
            disabled={busy}
            onClick={() => toggleForm("info")}
            aria-expanded={openForm === "info"}
            className={`${btnGhost} ${openForm === "info" ? "bg-primary/10" : ""}`}
          >
            <MessageCircleQuestion aria-hidden className="size-4" />
            طلب معلومات
          </button>
        )}
        {canMarkPublished && (
          <button
            type="button"
            disabled={busy}
            onClick={() => toggleForm("publish")}
            aria-expanded={openForm === "publish"}
            className={`inline-flex items-center gap-1.5 rounded-app border border-cyan-300 bg-cyan-50/50 px-3 py-1.5 text-sm text-cyan-700 transition hover:bg-cyan-100 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
              openForm === "publish" ? "bg-cyan-100" : ""
            }`}
          >
            <Globe aria-hidden className="size-4" />
            منشور مسبقاً
          </button>
        )}
        {canReject && (
          <button
            type="button"
            disabled={busy}
            onClick={() => toggleForm("reject")}
            aria-expanded={openForm === "reject"}
            className={`inline-flex items-center gap-1.5 rounded-app border border-red-300 px-3 py-1.5 text-sm text-red-600 transition hover:bg-red-50 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
              openForm === "reject" ? "bg-red-50" : ""
            }`}
          >
            <XCircle aria-hidden className="size-4" />
            رفض
          </button>
        )}
        {busy && (
          <span className="inline-flex items-center gap-1.5 text-xs text-text-secondary">
            <Loader2 aria-hidden className="size-3.5 animate-spin" />
            جارٍ التنفيذ…
          </span>
        )}
        {!anyButton && !busy && (
          <span className="text-xs text-text-secondary">
            لا توجد إجراءات متاحة في الحالة الحالية.
          </span>
        )}
      </div>

      {openForm === "reject" && (
        <form
          className="mt-3 flex flex-col gap-2 border-t border-border pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => rejectSubmission(submissionId, reason.trim()));
          }}
        >
          <label className="inline-flex items-center gap-1.5 text-xs font-bold text-text-secondary" htmlFor="reject-reason">
            <XCircle aria-hidden className="size-3.5" />
            سبب الرفض (سيُرسل إلى مقدم الطلب)
          </label>
          <textarea
            id="reject-reason"
            required
            rows={4}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            disabled={busy}
            className={inputCls}
          />
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className={`${btnPrimary} bg-red-600 hover:bg-red-700`}>
              <XCircle aria-hidden className="size-4" />
              تأكيد الرفض
            </button>
            <button type="button" disabled={busy} onClick={() => toggleForm("reject")} className={btnGhost}>
              إلغاء
            </button>
          </div>
        </form>
      )}

      {openForm === "info" && (
        <form
          className="mt-3 flex flex-col gap-2 border-t border-border pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => requestInfo(submissionId, message.trim()));
          }}
        >
          <label className="inline-flex items-center gap-1.5 text-xs font-bold text-text-secondary" htmlFor="info-message">
            <MessageCircleQuestion aria-hidden className="size-3.5" />
            المعلومات المطلوبة (سيُرسل إلى مقدم الطلب)
          </label>
          <textarea
            id="info-message"
            required
            rows={4}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            disabled={busy}
            className={inputCls}
          />
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className={btnPrimary}>
              <SendHorizontal aria-hidden className="size-4" />
              إرسال طلب المعلومات
            </button>
            <button type="button" disabled={busy} onClick={() => toggleForm("info")} className={btnGhost}>
              إلغاء
            </button>
          </div>
        </form>
      )}

      {openForm === "publish" && (
        <form
          className="mt-3 flex flex-col gap-2 border-t border-border pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (selectedApp) void run(() => markSubmissionPublished(submissionId, selectedApp.id));
          }}
        >
          <label className="inline-flex items-center gap-1.5 text-xs font-bold text-text-secondary">
            <Globe aria-hidden className="size-3.5 text-cyan-600" />
            التطبيق الموجود في الدليل (سيُرسل إشعار لمقدم الطلب بأن تطبيقه منشور مسبقاً)
          </label>
          <AppPicker apps={linkableApps} value={selectedApp} onChange={setSelectedApp} disabled={busy} />
          <p className="inline-flex items-start gap-1.5 text-xs text-text-secondary">
            <CheckCircle2 aria-hidden className="mt-0.5 size-3.5 shrink-0 text-cyan-600" />
            لا يتم إنشاء تطبيق جديد؛ يُربط الطلب بالقائمة الحالية وتُغلق دورة الطلب.
          </p>
          <div className="flex gap-2">
            <button type="submit" disabled={busy || !selectedApp} className={`${btnPrimary} bg-cyan-600 hover:bg-cyan-700`}>
              <Globe aria-hidden className="size-4" />
              تأكيد: منشور مسبقاً
            </button>
            <button type="button" disabled={busy} onClick={() => toggleForm("publish")} className={btnGhost}>
              إلغاء
            </button>
          </div>
        </form>
      )}

      {error && <div className="mt-3"><ErrorAlert message={error} onClose={() => setError(null)} /></div>}
    </div>
  );
}

/**
 * Searchable combobox over the already-fetched published apps (≤500 rows —
 * filtering is client-side). Keyboard: ArrowUp/Down move the active option,
 * Enter chooses it, Escape closes; mouse users click. The chosen app renders
 * as a removable pill so the confirm step stays visible before submit.
 */
function AppPicker({
  apps,
  value,
  onChange,
  disabled,
}: {
  apps: LinkableAppOption[];
  value: LinkableAppOption | null;
  onChange: (a: LinkableAppOption | null) => void;
  disabled?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const q = query.trim().toLowerCase();
  const results = q
    ? apps.filter(
        (a) => a.nameEn.toLowerCase().includes(q) || a.nameAr.includes(query.trim())
      )
    : apps;

  // Clamped, not reset: when filtering shrinks the list the highlighted row
  // stays valid without a setState-in-effect render cascade.
  const last = Math.max(0, results.length - 1);
  const activeIdx = Math.min(active, last);

  // Close on outside clicks (mousedown, so option clicks land before removal).
  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  // Keep the keyboard-active option visible while arrowing through the list.
  useEffect(() => {
    if (!open || !listRef.current) return;
    (listRef.current.children[activeIdx] as HTMLElement | undefined)?.scrollIntoView({ block: "nearest" });
  }, [activeIdx, open]);

  function choose(app: LinkableAppOption) {
    onChange(app);
    setQuery("");
    setOpen(false);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (!open) {
      if (["ArrowDown", "Enter", " "].includes(e.key) && !value) {
        setOpen(true);
        e.preventDefault();
      }
      return;
    }
    if (e.key === "ArrowDown" && results.length > 0) {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, last));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && results[activeIdx]) {
      e.preventDefault();
      choose(results[activeIdx]);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  const iconFallback = (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-text-secondary">
      <Globe aria-hidden className="size-4" />
    </span>
  );

  if (value) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-app border border-cyan-300 bg-cyan-50/50 px-3 py-2">
        <span className="flex min-w-0 items-center gap-2.5 text-sm text-text">
          {value.iconUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={value.iconUrl}
              alt=""
              loading="lazy"
              className="size-9 shrink-0 rounded-lg border border-border object-cover"
            />
          ) : (
            iconFallback
          )}
          <span className="min-w-0">
            <span className="block truncate font-medium">{value.nameEn}</span>
            <span className="block truncate text-xs text-text-secondary">{value.nameAr}</span>
          </span>
        </span>
        <button
          type="button"
          onClick={() => onChange(null)}
          aria-label="إزالة التطبيق المُحدد"
          disabled={disabled}
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-full text-text-secondary transition hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
        >
          <X aria-hidden className="size-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="relative" ref={boxRef}>
      <div className="relative">
        <Search
          aria-hidden
          className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-text-secondary"
        />
        <input
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls="publish-app-list"
          aria-autocomplete="list"
          aria-label="ابحث عن التطبيق المنشور"
          placeholder="ابحث باسم التطبيق (EN/AR)…"
          dir="auto"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          disabled={disabled}
          className={`${inputCls} ps-9 pe-9`}
        />
        {query && (
          <button
            type="button"
            aria-label="مسح البحث"
            onClick={() => setQuery("")}
            className="absolute end-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-text-secondary transition hover:bg-surface hover:text-text"
          >
            <X aria-hidden className="size-4" />
          </button>
        )}
      </div>

      {open && results.length > 0 && (
        <div
          ref={listRef}
          id="publish-app-list"
          role="listbox"
          className="absolute inset-x-0 z-20 mt-1 max-h-64 overflow-y-auto rounded-app border border-border bg-card shadow-app"
        >
          {results.map((a, i) => (
            <button
              key={a.id}
              type="button"
              role="option"
              aria-selected={i === activeIdx}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => {
                e.preventDefault();
                if (!disabled) choose(a);
              }}
              className={`flex w-full items-center gap-3 px-3 py-2 text-start text-sm transition-colors ${
                i === activeIdx ? "bg-cyan-600/10" : ""
              }`}
            >
              {a.iconUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={a.iconUrl}
                  alt=""
                  loading="lazy"
                  className="size-9 shrink-0 rounded-lg border border-border object-cover"
                />
              ) : (
                iconFallback
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-text">{a.nameEn}</span>
                <span className="block truncate text-xs text-text-secondary">{a.nameAr}</span>
              </span>
              {i === activeIdx && <Check aria-hidden className="ms-auto size-4 shrink-0 text-cyan-600" />}
            </button>
          ))}
        </div>
      )}

      {open && results.length === 0 && (
        <div className="absolute inset-x-0 z-20 mt-1 rounded-app border border-border bg-card px-3 py-4 text-center text-sm text-text-secondary shadow-app">
          لا توجد تطبيقات مطابقة
        </div>
      )}
    </div>
  );
}

/** Admin-only internal notes: textarea + save → saveAdminNotes, no log/email. */
export function AdminNotesEditor({
  submissionId,
  initialNotes,
}: {
  submissionId: number;
  initialNotes: string;
}) {
  const [notes, setNotes] = useState(initialNotes);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const result = await saveAdminNotes(submissionId, notes);
      if (result.ok) setSaved(true);
      else setError(result.message);
    } catch {
      setError("حدث خطأ غير متوقع. حاول مرة أخرى.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="flex flex-col gap-2" onSubmit={(e) => void onSubmit(e)}>
      <label className="inline-flex items-center gap-1.5 text-xs font-bold text-text-secondary" htmlFor="admin-notes">
        <Eye aria-hidden className="size-3.5" />
        ملاحظات المشرف (داخلية، لا تُرسل لمقدم الطلب)
      </label>
      <textarea
        id="admin-notes"
        rows={4}
        value={notes}
        onChange={(e) => {
          setNotes(e.target.value);
          setSaved(false);
        }}
        disabled={busy}
        className={inputCls}
      />
      <div className="flex items-center gap-3">
        <button type="submit" disabled={busy} className={btnPrimary}>
          {busy ? (
            <>
              <Loader2 aria-hidden className="size-4 animate-spin" />
              جارٍ الحفظ…
            </>
          ) : (
            "حفظ الملاحظات"
          )}
        </button>
        {saved && <span className="inline-flex items-center gap-1 text-sm font-medium text-green-600"><CheckCircle2 aria-hidden className="size-4" />تم حفظ الملاحظات بنجاح.</span>}
        {error && <span className="text-sm text-red-600">{error}</span>}
      </div>
    </form>
  );
}
