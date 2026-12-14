"use server";

import { revalidatePath } from "next/cache";
import { setSessionCustomerAction } from "@/app/actions/live-session";
import { createClient } from "@/lib/supabase/server";
import type { StationState } from "@/lib/types";

/**
 * Writes for the floor board.
 *
 * Both go through `game.*` RPCs rather than table writes, because both need
 * server-side authorisation and record_session additionally computes the money.
 * The client sends what it knows - which station, how many minutes, which
 * products - and nothing it sends decides a price.
 */

export interface ActionResult {
  ok: boolean;
  /** Ready to show a member of staff. Never a raw Postgres string. */
  message?: string;
}

/**
 * Postgres errors, translated for someone standing at a till mid-shift.
 *
 * The codes are the ones game.record_session() raises deliberately; anything
 * else falls through to a generic message with the code attached, so an
 * unexpected failure is still traceable in the logs without putting
 * `null value in column "created_by"` in front of a customer.
 */
function explain(code: string | undefined, message: string): string {
  switch (code) {
    case "42501":
      return "This account is not allowed to record sessions for the game shop.";
    case "23514":
      // Raised for both an out-of-stock item and a delisted one; the message
      // from Postgres names the product, so it is worth passing through.
      return message;
    case "23503":
      // A missing game.staff row lands here: sessions.created_by is a NOT NULL
      // foreign key to it, so a grant on its own is not enough to record a
      // sale. This is the single most likely first-run failure.
      return "This account has access but no staff record yet, so the sale cannot be attributed. Add a row in game.staff for it.";
    case "22023":
      return "Enter a session length of at least one minute.";
    default:
      return `Could not save the session${code ? ` (${code})` : ""}. ${message}`;
  }
}

export async function setStationStateAction(
  stationId: string,
  state: StationState,
): Promise<ActionResult> {
  const supabase = await createClient();

  const { error } = await supabase.rpc("set_station_state", {
    p_station_id: stationId,
    p_state: state,
  });

  if (error) {
    console.error("[floor] set_station_state failed", {
      stationId,
      state,
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint,
    });
    return { ok: false, message: explain(error.code, error.message) };
  }

  revalidatePath("/floor");
  return { ok: true };
}

export interface RecordSessionInput {
  stationId: string;
  minutes: number;
  items: { productId: string; qty: number }[];
  label: string | null;
  /** Registered customer's phone, to earn points. Optional. */
  customerPhone?: string | null;
}

export async function recordSessionAction(
  input: RecordSessionInput,
): Promise<ActionResult & { earned?: { points: number; customerName: string }; customerWarning?: string; field?: "phone" }> {
  const supabase = await createClient();

  // Check the phone BEFORE taking the sale: a mistyped number then stops the
  // save and staff fix it, instead of a recorded session with no customer.
  const phone = input.customerPhone?.trim();
  if (phone) {
    const { data: found, error: lookupError } = await supabase
      .schema("public")
      .rpc("find_customer_by_phone", { p_phone: phone });
    if (lookupError) {
      console.error("[floor] find_customer_by_phone failed", { code: lookupError.code, message: lookupError.message });
      return { ok: false, message: lookupError.message, field: "phone" };
    }
    if (!Array.isArray(found) || found.length === 0) {
      return { ok: false, message: "No customer is registered with that phone number. Ask them to sign up first.", field: "phone" };
    }
  }

  /**
   * Note what is NOT sent: no prices, no totals, no rate. The browser has all
   * of those on screen for the preview, and none of them are trusted. The
   * function re-derives every figure from the pricing and product rows, so a
   * tampered request cannot book a 90-minute VIP session for 300 MMK.
   */
  const { data: sessionId, error } = await supabase.rpc("record_session", {
    p_station_id: input.stationId,
    p_minutes: input.minutes,
    p_items: input.items.filter((i) => i.qty > 0),
    p_label: input.label,
  });

  if (error) {
    console.error("[floor] record_session failed", {
      stationId: input.stationId,
      minutes: input.minutes,
      itemCount: input.items.length,
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint,
    });
    return { ok: false, message: explain(error.code, error.message) };
  }

  revalidatePath("/floor");
  revalidatePath("/reports");

  // The sale is recorded whatever happens next: points must not undo money
  // already taken. The phone was checked above, so this rarely fails.
  if (!phone) return { ok: true };

  const attach = await setSessionCustomerAction(sessionId as string, phone);
  if (!attach.ok) return { ok: true, customerWarning: attach.message };
  return attach.customer
    ? { ok: true, earned: { points: attach.points ?? 0, customerName: attach.customer.name } }
    : { ok: true };
}

/**
 * A counter sale: snacks and drinks for someone who is not playing. No
 * station, no time, no customer, no payment method (client decision, same as
 * CueX billiards).
 *
 * Only product ids and quantities are sent. game.record_counter_sale prices
 * the lines from the database, refuses anything without a stock count or
 * beyond what is on the shelf, and takes the items off stock in the same
 * transaction.
 */
export async function recordCounterSaleAction(input: {
  items: { productId: string; qty: number }[];
  label: string | null;
}): Promise<ActionResult & { total?: number }> {
  const items = input.items.filter((i) => i.qty > 0);
  if (items.length === 0) return { ok: false, message: "Add at least one item." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("record_counter_sale", {
    p_items: items,
    p_label: input.label,
  });

  if (error) {
    console.error("[floor] record_counter_sale failed", {
      itemCount: items.length,
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint,
    });
    const message =
      error.code === "22023"
        ? "Add at least one item."
        : error.code === "42501"
          ? "This account is not allowed to record sales for the game shop."
          : explain(error.code, error.message);
    return { ok: false, message };
  }

  revalidatePath("/floor");
  revalidatePath("/reports");
  revalidatePath("/products");

  const total = Number((data as { total?: number } | null)?.total);
  return { ok: true, total: Number.isFinite(total) ? total : undefined };
}
