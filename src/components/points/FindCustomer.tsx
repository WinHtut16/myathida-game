"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { findCustomerAction } from "@/app/actions/points";
import { useT } from "@/i18n";

/**
 * Opens any registered customer by full phone number. The list below only
 * holds customers who already have points here, so this is how staff reach a
 * new customer, or one who only has an account from futsal or billiards.
 */
export function FindCustomer() {
  const { t } = useT();
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <form
      className="bg-surface border border-line rounded-md p-4 max-w-[460px]"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await findCustomerAction(phone);
          if (!r.ok || !r.customer) {
            setError(r.message ?? null);
            return;
          }
          setError(null);
          router.push(`/points/customers/${r.customer.id}`);
        });
      }}
    >
      <label htmlFor="find-customer" className="block text-sm font-semibold mb-2">
        {t("pts.findTitle")}
      </label>
      <div className="flex gap-2">
        <input
          id="find-customer"
          type="tel"
          inputMode="tel"
          autoComplete="off"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder={t("points.phonePlaceholder")}
          className="flex-1 min-w-0 bg-surface border border-line rounded-md px-3 py-2 text-sm outline-none focus:border-accent tabular-nums"
        />
        <button
          type="submit"
          disabled={pending || phone.trim() === ""}
          className="bg-accent text-white rounded-md px-4 py-2 text-sm font-semibold hover:bg-accent-strong disabled:opacity-50 transition-colors"
        >
          {t("pts.findOpen")}
        </button>
      </div>
      <p role={error ? "alert" : undefined} className={`text-2xs mt-2 mb-0 ${error ? "text-status-expired-ink" : "text-text-muted"}`}>
        {error ?? t("pts.findHint")}
      </p>
    </form>
  );
}
