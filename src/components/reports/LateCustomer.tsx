"use client";

import { useState, useTransition } from "react";
import { UserRound } from "lucide-react";
import { toast } from "sonner";
import { setSessionCustomerAction } from "@/app/actions/live-session";
import { findCustomerAction } from "@/app/actions/points";
import { useT } from "@/i18n";
import { maskPhone, withinLateWindow } from "@/lib/points";
import type { Session, SessionCustomer } from "@/lib/types";
import { fill } from "@/lib/ui";

/**
 * The customer on a FINISHED session, in its receipt. Staff may add a missing
 * one for 7 days; changing, removing, or adding later is the superadmin's.
 * game.set_session_customer() enforces all of it - this only avoids offering
 * a button that would be refused.
 *
 * Finding and adding are two steps on purpose: staff cannot undo a wrong
 * customer here, so they see the name before any points move.
 */
export function LateCustomer({
  session,
  isSuperadmin,
  pointsOn,
  onDone,
}: {
  session: Session;
  isSuperadmin: boolean;
  pointsOn: boolean;
  onDone: () => void;
}) {
  const { t } = useT();
  const [step, setStep] = useState<"view" | "change" | "remove">("view");
  const [phone, setPhone] = useState("");
  const [found, setFound] = useState<SessionCustomer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const { customer } = session;
  const open = isSuperadmin || withinLateWindow(session.endedAt ?? session.createdAt);

  const reset = () => {
    setStep("view");
    setFound(null);
    setError(null);
  };

  const find = () =>
    start(async () => {
      const r = await findCustomerAction(phone);
      setError(r.ok ? null : (r.message ?? null));
      setFound(r.customer ?? null);
    });

  const save = (value: string | null) =>
    start(async () => {
      const r = await setSessionCustomerAction(session.id, value);
      if (!r.ok) {
        setError(r.message ?? null);
        return;
      }
      toast.success(
        r.customer
          ? fill(t("points.lateAdded"), { name: r.customer.name, p: r.points ?? 0 })
          : t("points.lateRemoved"),
      );
      onDone();
    });

  const primary =
    "bg-accent text-white rounded-md px-3.5 py-2 text-xs font-semibold hover:bg-accent-strong disabled:opacity-45 transition-colors";
  const quiet = "text-xs font-semibold text-text-secondary hover:text-text disabled:opacity-50";

  return (
    <div className="mx-[22px] mb-4 border-t border-line-faint pt-3.5">
      <div className="text-2xs font-semibold uppercase tracking-caps text-text-muted mb-1.5">
        {t("points.customer")}
      </div>

      {customer && (
        <div className="flex items-center gap-2 text-sm">
          <UserRound size={15} className="text-accent flex-none" />
          <span className="font-medium truncate">{customer.name}</span>
          <span className="text-2xs text-text-muted tabular-nums flex-none">{maskPhone(customer.phone)}</span>
          <span className="ml-auto text-xs font-semibold tabular-nums flex-none">
            {fill(t("points.sessionPoints"), { p: session.pointsEarned })}
          </span>
        </div>
      )}

      {customer && isSuperadmin && step === "view" && (
        <div className="flex gap-4 mt-2">
          {pointsOn && (
            <button type="button" onClick={() => setStep("change")} className="text-xs font-semibold text-accent hover:underline">
              {t("points.lateChange")}
            </button>
          )}
          <button type="button" onClick={() => setStep("remove")} className="text-xs font-semibold text-status-expired-ink hover:underline">
            {t("points.remove")}
          </button>
        </div>
      )}

      {customer && step === "remove" && (
        <div className="mt-2">
          <p className="text-xs text-text-secondary m-0 mb-2">
            {fill(t("points.lateRemoveConfirm"), { name: customer.name, p: session.pointsEarned })}
          </p>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => save(null)}
              disabled={pending}
              className="bg-status-expired text-white rounded-md px-3.5 py-2 text-xs font-semibold disabled:opacity-45"
            >
              {t("points.remove")}
            </button>
            <button type="button" onClick={reset} disabled={pending} className={quiet}>
              {t("common.cancel")}
            </button>
          </div>
        </div>
      )}

      {!customer && !pointsOn && <p className="text-xs text-text-muted m-0">{t("points.off")}</p>}
      {!customer && pointsOn && !open && <p className="text-xs text-text-muted m-0">{t("points.lateExpired")}</p>}

      {pointsOn && open && !found && (!customer || step === "change") && (
        <form
          className={customer ? "mt-2" : undefined}
          onSubmit={(e) => {
            e.preventDefault();
            if (phone.trim()) find();
          }}
        >
          <div className="flex items-center gap-2">
            <input
              type="tel"
              inputMode="tel"
              autoComplete="off"
              aria-label={t("points.recordPhone")}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder={t("points.phonePlaceholder")}
              className="flex-1 min-w-0 bg-surface border border-line rounded-md px-3 py-2 text-sm outline-none focus:border-accent tabular-nums"
            />
            <button type="submit" disabled={pending || phone.trim() === ""} className={primary}>
              {t("points.find")}
            </button>
            {customer && (
              <button type="button" onClick={reset} disabled={pending} className={quiet}>
                {t("common.cancel")}
              </button>
            )}
          </div>
          {!error && !customer && <p className="text-2xs text-text-muted mt-1.5 mb-0">{t("points.lateHint")}</p>}
        </form>
      )}

      {found && (
        <div className={customer ? "mt-2" : undefined}>
          <p className="text-sm font-semibold m-0">
            {fill(t("points.lateConfirm"), { name: found.name })}{" "}
            <span className="text-2xs font-normal text-text-muted tabular-nums">{maskPhone(found.phone)}</span>
          </p>
          <p className="text-2xs text-status-warn-deep mt-1 mb-2.5">{t("points.lateWarn")}</p>
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => save(found.phone)} disabled={pending} className={primary}>
              {t("points.lateYes")}
            </button>
            <button type="button" onClick={reset} disabled={pending} className={quiet}>
              {t("common.cancel")}
            </button>
          </div>
        </div>
      )}

      {error && <p role="alert" className="text-2xs text-status-expired-ink mt-1.5 mb-0">{error}</p>}
    </div>
  );
}
