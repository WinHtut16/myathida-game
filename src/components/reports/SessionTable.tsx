"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Receipt, X, TriangleAlert, Undo2, ArrowRight, Plus, Minus, Trash2 } from "lucide-react";
import { correctSessionAction, editSessionSnacksAction, voidSessionAction } from "@/app/actions/sessions";
import type { SnackEditChange } from "@/app/actions/sessions";
import { LateCustomer } from "@/components/reports/LateCustomer";
import { TierBadge } from "@/components/station/TierBadge";
import { formatDateTime, formatDuration, formatMMK, formatMMKUnit } from "@/lib/format";
import type { Locale, Product, Session } from "@/lib/types";
import type { MessageKey } from "@/i18n";
import { previewCorrection } from "@/lib/pricing";
import { localizedName, useT } from "@/i18n";
import { withinLateWindow } from "@/lib/points";
import { fill } from "@/lib/ui";

/**
 * The session history table and its receipt modal.
 *
 * The only client component on this screen, and only because the receipt is a
 * modal. The rows themselves are plain markup handed down from the server.
 */
export function SessionTable({
  sessions,
  staffNames,
  canCorrect = false,
  canVoid = false,
  pointsOn = false,
  scroll = true,
  viewAllHref,
  emptyLabel,
  total,
  products = [],
}: {
  sessions: Session[];
  staffNames: Record<string, string>;
  /** Active products, for the "add a forgotten snack" picker. Empty = picker shows nothing to add. */
  products?: Product[];
  /** Fixing a wrong duration/amount, or a wrong snack. Open to any active staff. */
  canCorrect?: boolean;
  /** Cancelling a session outright (zeroes it). Superadmin-only. */
  canVoid?: boolean;
  /** The shop's points switch. Off = no "No customer" tags and nothing to add. */
  pointsOn?: boolean;
  /** Cap the body height and let it scroll — the dashboard's short tail.
      The full-history page owns its own paging, so it turns this off. */
  scroll?: boolean;
  /** When set, a link to the full session-history screen sits in the header. */
  viewAllHref?: string;
  /** Overrides the "nothing recorded" line (e.g. "no rows match the filters"). */
  emptyLabel?: string;
  /**
   * Count shown in the header. Defaults to `sessions.length`, which is right
   * when `sessions` IS the whole list (the full-history page's current page).
   * The dashboard passes only a short tail of a larger window, so it passes
   * the window's real total here - otherwise the header would understate how
   * many sessions the period actually had.
   */
  total?: number;
}) {
  const { t } = useT();
  const [receipt, setReceipt] = useState<Session | null>(null);
  const cols = "md:grid-cols-[1.5fr_1fr_.8fr_.9fr_.9fr_.5fr]";
  const count = total ?? sessions.length;

  return (
    <div className="bg-surface border border-line rounded-lg overflow-hidden">
      <div className="flex items-baseline justify-between gap-3 p-[18px] pb-3">
        <h2 className="text-sm font-bold m-0">{t("reports.history")}</h2>
        <div className="flex items-baseline gap-3">
          <span className="text-2xs text-text-muted tabular-nums">
            {count} {t(count === 1 ? "reports.sessionOne" : "reports.sessionMany")}
          </span>
          {viewAllHref && (
            <Link
              href={viewAllHref}
              prefetch={false}
              className="inline-flex items-center gap-1 text-2xs font-semibold text-accent hover:underline whitespace-nowrap"
            >
              {t("reports.viewAll")}
              <ArrowRight size={12} />
            </Link>
          )}
        </div>
      </div>

      {/* Real table from md up; below md each row collapses to a stacked
          card — see DESIGN.md's list pattern. The body scrolls when `scroll`
          is on, with the column head pinned so it stays readable. */}
      <div className={scroll ? "max-h-[62vh] overflow-y-auto" : undefined}>
        <div
          className={`hidden md:grid ${cols} gap-3 px-[18px] py-2.5 border-y border-line-faint text-2xs tracking-caps uppercase text-text-muted font-semibold ${
            scroll ? "sticky top-0 z-10 bg-surface" : ""
          }`}
        >
          <span>{t("reports.when")}</span>
          <span>{t("reports.station")}</span>
          <span className="text-right">{t("reports.time")}</span>
          <span className="text-right">{t("reports.snacks")}</span>
          <span className="text-right">{t("reports.total")}</span>
          <span />
        </div>

        {sessions.length === 0 && (
          <div className="px-[18px] py-10 text-center text-text-muted text-sm">
            {emptyLabel ?? t("reports.noneRecorded")}
          </div>
        )}

        {sessions.map((s) => (
        <div
          key={s.id}
          className={`flex flex-col gap-2 px-[18px] py-3 md:grid ${cols} md:gap-3 md:items-center border-b border-line-hair text-sm last:border-0 ${
            s.voidReason ? "bg-surface-sunken" : ""
          }`}
        >
          <div className="min-w-0">
            <div>{formatDateTime(s.createdAt)}</div>
            <div className="text-2xs text-text-muted truncate">
              {staffNames[s.createdBy] ?? t("reports.unknownStaff")}
              {s.label ? ` · ${s.label}` : ""}
            </div>
            {s.voidReason && (
              <div className="text-2xs text-status-warn-deep truncate mt-0.5">
                {t("reports.corrected")} · {s.voidReason}
              </div>
            )}
            {/* Only while any staff member can still fix it from the receipt. */}
            {pointsOn && canCorrect && !s.customer && !s.voidReason && !s.isCounterSale &&
              withinLateWindow(s.endedAt ?? s.createdAt) && (
                <span className="inline-block mt-1 rounded-full bg-status-warn-bg text-status-warn-ink px-2 py-0.5 text-2xs font-semibold">
                  {t("points.none")}
                </span>
              )}
          </div>
          <span className="flex items-center gap-2 min-w-0">
            <span className="truncate">{s.isCounterSale ? t("cs.row") : s.stationName}</span>
            {s.tier && <TierBadge tier={s.tier} />}
          </span>
          <div className="flex items-center justify-between gap-3 md:contents">
            <span className="tabular-nums md:text-right">
              {s.isCounterSale ? fill(t("cs.itemsCount"), { n: itemCount(s) }) : formatDuration(s.minutes)}
            </span>
            <span className="tabular-nums text-text-secondary md:text-right">
              {s.snacksTotal ? formatMMK(s.snacksTotal) : "—"}
            </span>
            <span
              className={`tabular-nums font-semibold md:text-right ${
                s.voidReason ? "text-text-muted line-through" : ""
              }`}
            >
              {formatMMK(s.total)}
            </span>
            <button
              onClick={() => setReceipt(s)}
              className="justify-self-center text-text-muted hover:text-accent flex-none"
              aria-label={`Receipt for ${s.stationName} at ${formatDateTime(s.createdAt)}`}
            >
              <Receipt size={16} />
            </button>
          </div>
        </div>
        ))}
      </div>

      {receipt && (
        <ReceiptModal
          session={receipt}
          canCorrect={canCorrect}
          canVoid={canVoid}
          pointsOn={pointsOn}
          products={products}
          onClose={() => setReceipt(null)}
        />
      )}
    </div>
  );
}

/** A closed session's order line, mid-edit in the "snacks" panel. */
interface WorkingLine {
  orderLineId: string;
  productId: string;
  productName: string;
  unitPrice: number;
  originalQty: number;
  qty: number;
  /** Stepped down to zero rather than deleted, so an accidental tap is one click to undo. */
  removed: boolean;
}

/** A snack tapped in from the picker, not yet on the order. */
interface NewLine {
  productId: string;
  productName: string;
  unitPrice: number;
  qty: number;
}

function ReceiptModal({
  session,
  canCorrect,
  canVoid,
  pointsOn,
  products,
  onClose,
}: {
  session: Session;
  products: Product[];
  canCorrect: boolean;
  canVoid: boolean;
  pointsOn: boolean;
  onClose: () => void;
}) {
  const { t, locale } = useT();
  // Three different repairs, and they must not be one mis-click apart. "fix"
  // re-prices the session and keeps the day it was taken on. "snacks" edits
  // the order lines. "cancel" writes the whole sale off and is terminal.
  const [mode, setMode] = useState<"fix" | "snacks" | "cancel" | null>(null);
  const [minutes, setMinutes] = useState(String(session.minutes));
  const [reason, setReason] = useState("");
  const [returnSnacks, setReturnSnacks] = useState(false);
  const [workingLines, setWorkingLines] = useState<WorkingLine[]>([]);
  const [newLines, setNewLines] = useState<NewLine[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const typedMinutes = Number(minutes);
  const minutesValid = Number.isInteger(typedMinutes) && typedMinutes > 0;
  const hasSnackChanges =
    workingLines.some((l) => l.removed || l.qty !== l.originalQty) || newLines.length > 0;
  const canSubmit =
    reason.trim().length > 0 &&
    (mode === "cancel" ||
      (mode === "fix" && minutesValid) ||
      (mode === "snacks" && hasSnackChanges));

  // The server re-derives all of this; the preview only exists so the owner
  // sees the number before committing. It replays the session's OWN frozen
  // pricing snapshot, never today's live `pricing` list — a price change
  // since sale must not move what this correction previews. A session
  // written before snapshots existed (soldPricing null) shows no preview
  // rather than guessing.
  const preview =
    mode === "fix" && minutesValid && session.soldPricing
      ? previewCorrection(typedMinutes, session.soldPricing, session.snacksTotal)
      : null;

  // Client-side only, same status as the "fix" preview above: the server is
  // still authoritative and re-sums order_lines itself on save.
  const snacksPreview =
    workingLines.filter((l) => !l.removed).reduce((n, l) => n + l.unitPrice * l.qty, 0) +
    newLines.reduce((n, l) => n + l.unitPrice * l.qty, 0);
  const totalPreview = session.playtimeTotal + snacksPreview;

  const open = (next: "fix" | "snacks" | "cancel") => {
    setMode(next);
    setError(null);
    setReason("");
    setMinutes(String(session.minutes));
    if (next === "snacks") {
      setWorkingLines(
        session.orders
          .filter((o) => !!o.id)
          .map((o) => ({
            orderLineId: o.id as string,
            productId: o.productId,
            productName: o.productName,
            unitPrice: o.unitPrice,
            originalQty: o.qty,
            qty: o.qty,
            removed: false,
          })),
      );
      setNewLines([]);
    }
  };

  const stepLine = (orderLineId: string, delta: number) =>
    setWorkingLines((lines) =>
      lines.map((l) => {
        if (l.orderLineId !== orderLineId) return l;
        if (l.removed) return delta > 0 ? { ...l, removed: false, qty: l.originalQty } : l;
        const qty = l.qty + delta;
        return qty <= 0 ? { ...l, removed: true } : { ...l, qty };
      }),
    );

  const addProduct = (p: Product) =>
    setNewLines((lines) => {
      const existing = lines.find((l) => l.productId === p.id);
      if (existing) {
        return lines.map((l) => (l.productId === p.id ? { ...l, qty: l.qty + 1 } : l));
      }
      return [...lines, { productId: p.id, productName: localizedName(locale, p), unitPrice: p.price, qty: 1 }];
    });

  const stepNewLine = (productId: string, delta: number) =>
    setNewLines((lines) =>
      lines
        .map((l) => (l.productId === productId ? { ...l, qty: l.qty + delta } : l))
        .filter((l) => l.qty > 0),
    );

  const buildSnackChanges = (): SnackEditChange[] => [
    ...workingLines
      .filter((l) => l.removed)
      .map((l): SnackEditChange => ({ kind: "remove", orderLineId: l.orderLineId })),
    ...workingLines
      .filter((l) => !l.removed && l.qty !== l.originalQty)
      .map((l): SnackEditChange => ({ kind: "setQty", orderLineId: l.orderLineId, qty: l.qty })),
    ...newLines.map((l): SnackEditChange => ({ kind: "add", productId: l.productId, qty: l.qty })),
  ];

  const submit = () =>
    startTransition(async () => {
      const r =
        mode === "fix"
          ? await correctSessionAction(session.id, typedMinutes, reason)
          : mode === "snacks"
            ? await editSessionSnacksAction(session.id, buildSnackChanges(), reason)
            : // A counter sale is only snacks: cancelling it always returns them
              // (the database enforces this too).
              await voidSessionAction(session.id, reason, session.isCounterSale || returnSnacks);
      if (r.ok) onClose();
      else setError(r.message ?? "Could not change the session.");
    });
  return (
    <div
      className="fixed inset-0 z-[var(--z-modal)] flex items-center justify-center bg-black/40 p-3 sm:p-6"
      onClick={onClose}
    >
      <div
        className="w-[420px] max-w-full max-h-[90vh] overflow-y-auto bg-surface rounded-xl shadow-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between p-4 sm:p-[18px] px-4 sm:px-[22px] border-b border-line-faint">
          <div className="flex items-center gap-2">
            <span className="text-lg font-bold">{session.isCounterSale ? t("cs.row") : session.stationName}</span>
            {session.tier && <TierBadge tier={session.tier} />}
          </div>
          <button onClick={onClose} className="text-text-muted hover:text-text" aria-label={t("common.close")}>
            <X size={18} />
          </button>
        </div>
        <div className="p-[22px] flex flex-col gap-3">
          <div className="text-xs text-text-muted">{formatDateTime(session.createdAt)}</div>
          {session.isCounterSale ? (
            <div className="text-xs text-text-secondary">{t("cs.noTime")}</div>
          ) : (
            <Row
              label={`${t("reports.playtime")} · ${formatDuration(session.minutes)} · ${formatMMK(session.ratePerHour)}/hr`}
              value={formatMMK(session.playtimeTotal)}
            />
          )}
          {!session.isCounterSale && session.chargedMinutes !== session.minutes && (
            <div className="text-2xs text-text-muted -mt-1.5">
              {fill(t("reports.chargedAs"), { m: formatDuration(session.chargedMinutes) })}
            </div>
          )}
          {session.orders.map((o) => (
            <Row
              key={o.productId || o.productName}
              label={`${o.qty} × ${o.productName}`}
              value={formatMMK(o.lineTotal)}
              muted
            />
          ))}
        </div>
        {session.voidReason && (
          <div className="mx-[22px] mb-4 flex items-start gap-2.5 rounded-md border border-status-warn-bd bg-status-warn-bg px-3.5 py-2.5 text-xs text-status-warn-ink">
            <TriangleAlert size={15} className="mt-px flex-none" />
            <div>
              <strong className="font-semibold">{t("reports.corrected")}.</strong>{" "}
              {session.voidReason}
            </div>
          </div>
        )}

        {session.correctedAt && session.originalTotal !== null && (
          <div className="mx-[22px] mb-4 rounded-md border border-line bg-surface-sunken px-3.5 py-2.5 text-xs text-text-secondary">
            <strong className="font-semibold text-text">{t("reports.corrected")}.</strong>{" "}
            {fill(t("reports.correctedFrom"), {
              m: formatDuration(session.originalChargedMinutes ?? 0),
              v: formatMMK(session.originalTotal),
            })}
            {session.correctionReason ? ` · ${session.correctionReason}` : ""}
          </div>
        )}

        {session.snackEditedAt && session.originalSnacksTotal !== null && (
          <div className="mx-[22px] mb-4 rounded-md border border-line bg-surface-sunken px-3.5 py-2.5 text-xs text-text-secondary">
            <strong className="font-semibold text-text">{t("reports.snacksCorrected")}.</strong>{" "}
            {fill(t("reports.snacksCorrectedFrom"), {
              v: formatMMK(session.originalSnacksTotal),
              n: formatMMK(session.snacksTotal),
            })}
            {session.snackEditReason ? ` · ${session.snackEditReason}` : ""}
          </div>
        )}

        {canCorrect && !mode && !session.voidReason && !session.isCounterSale && (
          <LateCustomer session={session} isSuperadmin={canVoid} pointsOn={pointsOn} onDone={onClose} />
        )}

        {mode && (
          <div className="mx-[22px] mb-4 rounded-md border border-line bg-surface-sunken p-3.5">
            {error && (
              <div className="mb-2.5 text-xs text-status-expired-ink">{error}</div>
            )}
            {mode === "fix" && (
              <>
                <label className="block text-2xs tracking-caps uppercase text-text-muted font-semibold mb-1.5">
                  {t("reports.correctMinutes")}
                </label>
                <input
                  autoFocus
                  type="number"
                  min={1}
                  step={1}
                  inputMode="numeric"
                  value={minutes}
                  onChange={(e) => setMinutes(e.target.value)}
                  disabled={pending}
                  className="cat-input"
                />
                {/* The charge is re-derived on the server from this number and
                    the tier's blocks, exactly as the timer does it. Saying so
                    stops anyone expecting the typed minutes to be the price. */}
                <div className="text-2xs text-text-muted mt-1.5 mb-2.5">
                  {t("reports.correctMinutesHint")}
                </div>
                {preview && (
                  <div className="mb-3 flex items-center justify-between gap-3 rounded-md border border-line-soft bg-surface px-3 py-2 text-xs">
                    <span className="text-text-secondary">
                      {fill(t("reports.correctPreview"), {
                        m: formatDuration(preview.chargedMinutes),
                      })}
                    </span>
                    <span className="tabular-nums font-semibold flex-none">
                      <span className="text-text-muted line-through">
                        {formatMMK(session.total)}
                      </span>{" "}
                      <ArrowRight size={11} className="inline -mt-px" />{" "}
                      {formatMMK(preview.total)}
                    </span>
                  </div>
                )}
              </>
            )}
            {mode === "snacks" && (
              <SnackEditPanel
                t={t}
                locale={locale}
                pending={pending}
                workingLines={workingLines}
                newLines={newLines}
                products={
                  // A counter sale only ever sells counted, in-stock items.
                  session.isCounterSale
                    ? products.filter((p) => p.stock !== null && p.stock > 0)
                    : products
                }
                onStepLine={stepLine}
                onStepNewLine={stepNewLine}
                onAddProduct={addProduct}
                oldTotal={session.total}
                totalPreview={totalPreview}
                hasSnackChanges={hasSnackChanges}
              />
            )}
            <label className="block text-2xs tracking-caps uppercase text-text-muted font-semibold mb-1.5">
              {mode === "fix"
                ? t("reports.correctReason")
                : mode === "snacks"
                  ? t("reports.editSnacksReason")
                  : t("reports.cancelReason")}
            </label>
            <input
              autoFocus={mode === "cancel"}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                mode === "fix"
                  ? t("reports.correctReasonHint")
                  : mode === "snacks"
                    ? t("reports.editSnacksReasonHint")
                    : t("reports.cancelReasonHint")
              }
              disabled={pending}
              className="cat-input"
            />
            {mode === "cancel" && (
              <div className="text-2xs text-status-expired-ink mt-1.5">
                {t("reports.cancelNote")}
                {session.isCounterSale && <> {t("cs.cancelReturns")}</>}
              </div>
            )}
            {mode === "cancel" && session.orders.length > 0 && !session.isCounterSale && (
              <label className="flex items-start gap-2 mt-3 text-xs text-text-secondary">
                <input
                  type="checkbox"
                  checked={returnSnacks}
                  onChange={(e) => setReturnSnacks(e.target.checked)}
                  disabled={pending}
                  className="mt-0.5"
                />
                {/*
                  Off by default: the usual correction is a mistyped duration,
                  where the customer really did drink the Coke. Returning it
                  every time would quietly inflate the shelf count.
                */}
                <span>{t("reports.returnSnacks")}</span>
              </label>
            )}
            <div className="flex items-center gap-2 mt-3.5">
              <button
                onClick={submit}
                disabled={pending || !canSubmit}
                className={`${
                  mode === "cancel" ? "bg-status-expired" : "bg-accent"
                } text-white rounded-md px-4 py-2 text-sm font-semibold disabled:opacity-45`}
              >
                {pending
                  ? t("record.saving")
                  : mode === "fix"
                    ? t("reports.correctConfirm")
                    : mode === "snacks"
                      ? t("reports.editSnacksConfirm")
                      : t("reports.cancelConfirm")}
              </button>
              <button
                onClick={() => setMode(null)}
                disabled={pending}
                className="text-sm text-text-secondary font-semibold"
              >
                {t("common.cancel")}
              </button>
            </div>
          </div>
        )}

        {(canCorrect || canVoid) && !session.voidReason && !mode && (
          <div className="px-[22px] pb-4 flex items-center gap-4">
            {canCorrect && !session.isCounterSale && (
              <button
                onClick={() => open("fix")}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline"
              >
                <Undo2 size={14} />
                {t("reports.correct")}
              </button>
            )}
            {canCorrect && (
              <button
                onClick={() => open("snacks")}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline"
              >
                <Plus size={14} />
                {t("reports.editSnacks")}
              </button>
            )}
            {canVoid && (
              <button
                onClick={() => open("cancel")}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-status-expired-ink hover:underline"
              >
                {t("reports.cancelSession")}
              </button>
            )}
          </div>
        )}

        <div className="bg-ink p-4 px-[22px] flex items-center justify-between">
          <span className="text-rail-text text-sm uppercase tracking-caps">{t("reports.total")}</span>
          <span className="text-white font-display text-2xl font-bold tabular-nums tracking-tight">
            {formatMMKUnit(session.total)}
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * The "edit snacks" panel inside the fix/cancel modal: current order lines
 * with a qty stepper, a picker for a forgotten item, and a running total
 * preview. Kept as its own component so ReceiptModal's JSX does not grow a
 * third deeply-nested mode inline.
 */
function SnackEditPanel({
  t,
  locale,
  pending,
  workingLines,
  newLines,
  products,
  onStepLine,
  onStepNewLine,
  onAddProduct,
  oldTotal,
  totalPreview,
  hasSnackChanges,
}: {
  t: (key: MessageKey) => string;
  locale: Locale;
  pending: boolean;
  workingLines: WorkingLine[];
  newLines: NewLine[];
  products: Product[];
  onStepLine: (orderLineId: string, delta: number) => void;
  onStepNewLine: (productId: string, delta: number) => void;
  onAddProduct: (p: Product) => void;
  oldTotal: number;
  totalPreview: number;
  hasSnackChanges: boolean;
}) {
  return (
    <div className="mb-3">
      {workingLines.length === 0 && newLines.length === 0 ? (
        <p className="text-xs text-text-muted m-0 mb-2.5">{t("session.noSnacks")}</p>
      ) : (
        <ul className="list-none p-0 m-0 mb-2.5 space-y-1.5">
          {workingLines.map((l) => (
            <li
              key={l.orderLineId}
              className={`flex items-center justify-between gap-2 text-sm ${l.removed ? "opacity-50" : ""}`}
            >
              <span className={`min-w-0 truncate ${l.removed ? "line-through text-text-muted" : "text-text"}`}>
                {l.removed ? l.originalQty : l.qty}× {l.productName}
                {!l.removed && l.qty !== l.originalQty && (
                  <span className="text-2xs text-text-muted"> ({l.originalQty} → {l.qty})</span>
                )}
              </span>
              <span className="flex items-center gap-1 flex-none">
                {l.removed ? (
                  <button
                    type="button"
                    onClick={() => onStepLine(l.orderLineId, 1)}
                    disabled={pending}
                    aria-label={t("common.undo")}
                    className="inline-flex items-center gap-1 text-2xs font-semibold text-accent hover:underline disabled:opacity-50"
                  >
                    <Undo2 size={12} />
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => onStepLine(l.orderLineId, -1)}
                      disabled={pending}
                      aria-label={t("session.remove")}
                      className="text-text-muted hover:text-status-expired-ink disabled:opacity-50"
                    >
                      {l.qty <= 1 ? <Trash2 size={14} /> : <Minus size={14} />}
                    </button>
                    <button
                      type="button"
                      onClick={() => onStepLine(l.orderLineId, 1)}
                      disabled={pending}
                      aria-label={t("session.addSnack")}
                      className="text-text-muted hover:text-accent disabled:opacity-50"
                    >
                      <Plus size={14} />
                    </button>
                  </>
                )}
              </span>
            </li>
          ))}
          {newLines.map((l) => (
            <li key={l.productId} className="flex items-center justify-between gap-2 text-sm">
              <span className="min-w-0 truncate text-text">
                {l.qty}× {l.productName}{" "}
                <span className="text-2xs text-accent font-semibold">{t("common.new")}</span>
              </span>
              <span className="flex items-center gap-1 flex-none">
                <button
                  type="button"
                  onClick={() => onStepNewLine(l.productId, -1)}
                  disabled={pending}
                  aria-label={t("session.remove")}
                  className="text-text-muted hover:text-status-expired-ink disabled:opacity-50"
                >
                  {l.qty <= 1 ? <Trash2 size={14} /> : <Minus size={14} />}
                </button>
                <button
                  type="button"
                  onClick={() => onStepNewLine(l.productId, 1)}
                  disabled={pending}
                  aria-label={t("session.addSnack")}
                  className="text-text-muted hover:text-accent disabled:opacity-50"
                >
                  <Plus size={14} />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="text-2xs font-semibold uppercase tracking-wide text-text-muted mb-1.5">
        {t("session.addSnack")}
      </div>
      <div className="space-y-1.5 max-h-[180px] overflow-auto mb-3">
        {products.map((p) => {
          const out = p.stock !== null && p.stock <= 0;
          return (
            <button
              type="button"
              key={p.id}
              onClick={() => onAddProduct(p)}
              disabled={pending || out}
              className={`w-full flex items-center justify-between gap-2 border rounded-md px-3 py-1.5 text-xs transition-colors ${
                out
                  ? "border-line bg-line-faint text-text-muted cursor-not-allowed"
                  : "border-line bg-surface text-text hover:border-accent hover:bg-accent-soft"
              }`}
            >
              <span className="min-w-0 truncate">{localizedName(locale, p)}</span>
              <span className="flex items-center gap-2 flex-none">
                <span className="tabular-nums text-text-secondary">{formatMMK(p.price)}</span>
                {out ? <span>{t("session.outOfStock")}</span> : <Plus size={13} className="text-accent" />}
              </span>
            </button>
          );
        })}
      </div>

      {hasSnackChanges && (
        <div className="mb-3 flex items-center justify-between gap-3 rounded-md border border-line-soft bg-surface px-3 py-2 text-xs">
          <span className="text-text-secondary">{t("reports.total")}</span>
          <span className="tabular-nums font-semibold flex-none">
            <span className="text-text-muted line-through">{formatMMK(oldTotal)}</span>{" "}
            <ArrowRight size={11} className="inline -mt-px" /> {formatMMK(totalPreview)}
          </span>
        </div>
      )}
    </div>
  );
}

function Row({ label, value, muted = false }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className="flex justify-between text-sm gap-4">
      <span className={muted ? "text-text-secondary" : ""}>{label}</span>
      <span className="tabular-nums flex-none">{value}</span>
    </div>
  );
}

/** How many items a counter sale holds, shown where a session shows its time. */
function itemCount(s: Session): number {
  return s.orders.reduce((n, o) => n + o.qty, 0);
}
