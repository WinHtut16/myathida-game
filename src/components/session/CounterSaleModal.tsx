"use client";

import { useState, useTransition } from "react";
import { Check, Minus, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { recordCounterSaleAction } from "@/app/actions/floor";
import { localizedName, useT } from "@/i18n";
import { cx, fill } from "@/lib/ui";
import { formatMMK, formatMMKUnit } from "@/lib/format";
import type { Product } from "@/lib/types";

/**
 * Snacks and drinks for someone who is not playing. Same picker as
 * RecordSessionModal, without station, time, customer or payment, and only
 * products that have a stock count above zero. Only ids and quantities are
 * sent; game.record_counter_sale prices the lines again from the database
 * and takes them off the shelf.
 */
export function CounterSaleModal({
  products,
  onClose,
}: {
  products: Product[];
  onClose: () => void;
}) {
  const { t, locale } = useT();
  const [saving, startSaving] = useTransition();
  const [cart, setCart] = useState<Record<string, number>>({});
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);

  // "In stock" means a counted product with at least one on the shelf.
  const inStock = products.filter((p) => p.active && p.stock !== null && p.stock > 0);
  const total = Object.entries(cart).reduce(
    (sum, [id, qty]) => sum + (products.find((p) => p.id === id)?.price ?? 0) * qty,
    0,
  );
  const hasItems = Object.keys(cart).length > 0;

  const setQty = (id: string, delta: number) =>
    setCart((c) => {
      const stock = products.find((p) => p.id === id)?.stock ?? 0;
      const next = Math.min(stock, Math.max(0, (c[id] ?? 0) + delta));
      const copy = { ...c };
      if (next === 0) delete copy[id];
      else copy[id] = next;
      return copy;
    });

  // Stays open until the database confirms, so a refused sale (someone else
  // sold the last one) is never shown as saved, and the cart is kept to fix.
  const save = () => {
    if (!hasItems || saving) return;
    setError(null);
    startSaving(async () => {
      const result = await recordCounterSaleAction({
        items: Object.entries(cart).map(([productId, qty]) => ({ productId, qty })),
        label: label.trim() || null,
      });
      if (!result.ok) {
        setError(result.message ?? t("cs.none"));
        return;
      }
      toast.success(result.total != null ? `${t("cs.toast")} · ${formatMMKUnit(result.total)}` : t("cs.toast"));
      onClose();
    });
  };

  return (
    <div className="fixed inset-0 z-[var(--z-modal)] flex items-center justify-center bg-black/40 p-3 sm:p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="counter-sale-title"
        className="w-[560px] max-w-full max-h-[86vh] bg-surface rounded-xl shadow-modal overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between p-4 sm:p-[18px] px-4 sm:px-[22px] border-b border-line-faint">
          <div>
            <div id="counter-sale-title" className="text-lg font-bold">{t("cs.title")}</div>
            <div className="text-xs text-text-muted">{t("cs.subtitle")}</div>
          </div>
          <button onClick={onClose} className="text-text-muted hover:text-text" aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="p-4 sm:p-[22px] flex flex-col gap-[18px] overflow-auto">
          <div>
            <Label>{t("cs.items")}</Label>
            {inStock.length === 0 ? (
              <p className="text-sm text-text-muted m-0">{t("cs.none")}</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {inStock.map((p) => {
                  const qty = cart[p.id] ?? 0;
                  const atMax = qty >= (p.stock ?? 0);
                  return (
                    <div
                      key={p.id}
                      className={cx(
                        "flex items-center justify-between gap-2 border rounded-md px-3 py-2 transition-colors",
                        qty > 0 ? "border-accent bg-accent-soft" : "border-line",
                      )}
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold truncate">{localizedName(locale, p)}</div>
                        <div className="text-2xs text-text-muted tabular-nums">
                          {formatMMK(p.price)} · {fill(t("cs.left"), { n: (p.stock ?? 0) - qty })}
                        </div>
                      </div>
                      {qty > 0 ? (
                        <div className="flex items-center gap-1.5 bg-accent rounded-md p-0.5 flex-none">
                          <button
                            className="w-7 h-7 flex items-center justify-center text-white"
                            onClick={() => setQty(p.id, -1)}
                            aria-label={`Remove one ${p.nameEn}`}
                          >
                            <Minus size={13} />
                          </button>
                          <span className="text-white font-display text-sm tabular-nums min-w-3 text-center">{qty}</span>
                          <button
                            className="w-7 h-7 flex items-center justify-center text-white disabled:opacity-40"
                            onClick={() => setQty(p.id, 1)}
                            disabled={atMax}
                            aria-label={`Add one ${p.nameEn}`}
                          >
                            <Plus size={13} />
                          </button>
                        </div>
                      ) : (
                        <button
                          className="w-8 h-8 rounded-md bg-line-faint border border-line-soft flex items-center justify-center flex-none hover:bg-accent-soft hover:border-accent transition-colors"
                          onClick={() => setQty(p.id, 1)}
                          aria-label={`Add one ${p.nameEn}`}
                        >
                          <Plus size={14} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            <Label>
              {t("record.label")} <span className="normal-case tracking-normal font-normal">{t("record.optional")}</span>
            </Label>
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="w-full border border-line rounded-md px-3 py-2.5 text-sm outline-none"
            />
          </div>

          {error && (
            <p role="alert" className="text-sm text-status-expired-ink m-0">
              {error}
            </p>
          )}
        </div>

        <div className="border-t border-line-faint bg-surface-sunken p-4 px-4 sm:px-[22px] flex items-center justify-end gap-4">
          <div className="text-right">
            <div className="text-2xs text-text-muted uppercase tracking-caps">{t("record.total")}</div>
            <div className="font-display text-xl font-bold tabular-nums tracking-tight">{formatMMKUnit(total)}</div>
          </div>
          <button
            onClick={save}
            disabled={!hasItems || saving}
            className="bg-status-active text-white rounded-md px-5 py-3 text-sm font-semibold flex items-center gap-1.5 disabled:opacity-50 hover:brightness-95 transition"
          >
            <Check size={16} />
            {saving ? t("record.saving") : t("cs.save")}
          </button>
        </div>
      </div>
    </div>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <div className="text-2xs tracking-caps uppercase text-text-muted font-semibold mb-2">{children}</div>;
}
