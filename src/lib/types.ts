// Domain types — mirror the Supabase schema.
//
// A session used to be only a completed record typed in after the customer
// left. It can now also be LIVE: staff start it, add snacks while the customer
// plays, and close it to take payment. Both paths still exist - staff forget to
// press Start, and a session nobody can record is revenue nobody can see.

/** Pricing tier. VIP is a PS5 in the VIP room at a higher rate. */
export type Tier = "PS4" | "PS5" | "VIP" | "CINEMA";

export type Role = "superadmin" | "admin";

export type ProductCategory = "snack" | "drink";

export type Locale = "en" | "my";

export type PaymentMethod = "cash" | "kbzpay" | "wave" | "other";

export interface Staff {
  id: string;
  name: string;
  phone: string | null; // normal admins sign in by phone; superadmins by email
  email: string | null;
  role: Role;
  active: boolean;
  createdBy: string | null;
}

export type StationState = "free" | "reserved" | "occupied";

export interface Station {
  id: string;
  name: string; // "TV 1", "VIP"
  tier: Tier;
  status: "available" | "maintenance";
  /**
   * Free / reserved / occupied. Not independent truth for 'occupied':
   * game.open_session and game.close_session maintain that transition, and
   * game.set_station_state refuses to contradict a live session. 'reserved'
   * is staff-only, set from the floor board, for holding a TV without
   * billing anyone yet.
   */
  state: StationState;
  sortOrder: number;
}

/**
 * One admin-set (duration, price) point. `rate` is the TOTAL price for
 * exactly durationMinutes of play — not an hourly rate — so that a single
 * point at (60, 5000) means exactly what rate_per_hour used to mean.
 */
export interface PricingTier {
  durationMinutes: number;
  rate: number;
}

export interface Pricing {
  tier: Tier;
  /**
   * Admin-set (duration, price) points, independently set — 90 is never
   * derived from 60+30. Any duration not landing exactly on a point (any
   * live-session or typed-in minute count) is priced by piecewise-linear
   * interpolation through these points plus an implicit (0,0) origin,
   * extrapolated beyond the highest point using the last segment's slope.
   * See pricing.ts. Does not itself include the (0,0) origin.
   */
  tiers: PricingTier[];
  /**
   * Convenience: the 60-minute point's rate, for display-only readers that
   * predate per-duration tiers (StationTile, LiveSessionView,
   * RecordSessionModal, the PricingView save button). Never used for
   * billing math.
   */
  ratePerHour: number; // MMK
  minMinutes: number; // minimum charged minutes (configurable; default 30)
  /**
   * Block size and grace period for a LIVE session, matching billiards
   * (10 and 5). Elapsed time rounds up to a whole block once the grace is
   * spent, so 62 minutes bills as 60 rather than 70. Per tier, so the VIP room
   * can bill in different blocks from a PS4.
   */
  incrementMinutes: number;
  graceMinutes: number;
}

/**
 * The pricing structure snapshotted onto a session at the moment its rate
 * was decided (open_session / record_session), replayed by
 * previewCorrection()/game.correct_session() instead of today's live
 * pricing — so a price change since sale can never move a bill already
 * charged. `points` always includes the (0,0) origin explicitly, matching
 * what game.pricing_curve() materializes.
 */
export interface SoldPricing {
  points: PricingTier[];
  minMinutes: number;
  incrementMinutes: number;
  graceMinutes: number;
}

export interface Product {
  id: string;
  nameEn: string;
  nameMy: string;
  category: ProductCategory;
  price: number;
  stock: number | null;
  active: boolean;
}

export type TitlePlatform = "PS4" | "PS5";
export const TITLE_GENRES = [
  "action",
  "adventure",
  "fighting",
  "racing",
  "sports",
  "shooter",
  "horror",
  "party",
  "family",
  "rpg",
  "other",
] as const;
export type TitleGenre = (typeof TITLE_GENRES)[number];

/** A game on the shelf (game.titles), shown to customers on the park's /games page. */
export interface GameTitle {
  id: string;
  title: string;
  platforms: TitlePlatform[];
  genre: TitleGenre;
  maxPlayers: number;
  coverUrl: string | null;
  isNew: boolean;
  isPopular: boolean;
  visible: boolean;
  sortOrder: number;
  /** Short descriptions for the park page (game-titles-details-migration.sql). */
  descriptionEn: string | null;
  descriptionMy: string | null;
  /** Two or more people can play together on one screen. */
  localCoop: boolean;
  online: boolean;
  /** Shown in the Featured spotlight at the top of the park's library. */
  featured: boolean;
}

/** A snack/drink line attached to a session, live or recorded. */
export interface OrderLine {
  /** Present for a live session, where a line can still be removed. */
  id?: string;
  productId: string;
  productName: string; // snapshot
  qty: number;
  unitPrice: number; // snapshot
  lineTotal: number;
}

/** A completed, recorded session. Immutable history row. */
export interface Session {
  id: string;
  stationId: string;
  stationName: string; // snapshot (station may be renamed later)
  /** Null only on a counter sale, which has no station. */
  tier: Tier | null;
  /**
   * A counter sale: snacks/drinks only, no station, no time, no customer, no
   * payment method (game-counter-sale-migration.sql).
   */
  isCounterSale: boolean;
  ratePerHour: number; // snapshot
  /**
   * The full pricing curve + blocking rule in effect when this session's
   * rate was decided. previewCorrection()/correct_session() replay against
   * this, never against today's live pricing. Null only on rows written
   * before this column existed and not yet backfilled.
   */
  soldPricing: SoldPricing | null;
  minutes: number; // actual entered duration
  chargedMinutes: number; // max(minutes, minMinutes)
  playtimeTotal: number;
  snacksTotal: number;
  total: number;
  label: string | null; // optional customer note
  orders: OrderLine[];
  /** 'closed' for every historical row; 'active' only while one is running. */
  status: "active" | "closed";
  startedAt: string | null; // null for rows typed in before live sessions existed
  endedAt: string | null;
  paymentMethod: PaymentMethod | null;
  waivedMinutes: number;
  createdBy: string;
  createdAt: string; // ISO
  /** Set when the session was cancelled. The row is kept and its charge zeroed. */
  voidReason: string | null;
  voidedAt: string | null;
  /**
   * Set when a superadmin re-priced this session to a different duration. The
   * original figures are kept so the history can show both, and `createdAt` is
   * deliberately untouched so the money stays on the day it was taken.
   * Null on every session that has never been corrected.
   */
  originalMinutes: number | null;
  originalChargedMinutes: number | null;
  originalTotal: number | null;
  correctionReason: string | null;
  correctedAt: string | null;
  /**
   * Set when an admin added, removed, or re-quantified snacks on this session
   * after it closed. originalSnacksTotal is filled once, the first time, so a
   * second edit still shows what the customer's snacks originally totalled.
   * Null on every session that has never had its snacks edited.
   */
  originalSnacksTotal: number | null;
  snackEditReason: string | null;
  snackEditedAt: string | null;
  /** Who earned this session's points. Null = nobody was added. */
  customer: SessionCustomer | null;
  /** Points the session gave, from its charged minutes and frozen rule. */
  pointsEarned: number;
}

/**
 * A session that is running right now.
 *
 * It has no totals yet - that is the point, and why the columns are nullable in
 * the database. The bill is derived from startedAt on every render rather than
 * stored anywhere, so a reload, a second device, or a staff member going home
 * all show the same number.
 */
export interface ActiveSession {
  id: string;
  stationId: string;
  stationName: string;
  tier: Tier;
  ratePerHour: number; // snapshot, so a mid-session price change cannot move the bill
  soldPricing: SoldPricing; // snapshot of the full curve, same reason
  startedAt: string; // ISO, from the server — never a client clock
  label: string | null;
  orders: OrderLine[];
  /** Registered customer earning points on this session, if staff attached one. */
  customer?: SessionCustomer | null;
}

/** A registered customer (shared hub account) attached to a session. */
export interface SessionCustomer {
  id: string;
  name: string;
  phone: string;
}

/** public.point_rules for the game shop: N points per full block of paid minutes. */
export interface PointRule {
  blockMinutes: number;
  pointsPerBlock: number;
  isActive: boolean;
}

/** Station joined with derived floor state — what the occupancy board renders. */
export interface StationView {
  station: Station;
  state: StationState;
  rate: number;
  pricing: Pricing;
  /** Null when the TV is free, reserved, or occupied only by the manual flag. */
  active: ActiveSession | null;
}

// ── Points & rewards (game shop), via the hub's public.loyalty_* functions ──

export interface LoyaltyReward {
  id: string;
  name: string;
  nameMy: string | null;
  description: string | null;
  descriptionMy: string | null;
  pointsCost: number;
  stock: number | null;
  isActive: boolean;
}

export type LoyaltyRequestStatus = "pending" | "approved" | "rejected" | "cancelled";

export interface LoyaltyRequest {
  id: string;
  status: LoyaltyRequestStatus;
  requestedAt: string;
  resolvedAt: string | null;
  notes: string | null;
  pointsCost: number;
  reward: { id: string; name: string; nameMy: string | null };
  customer: { id: string; username: string; phone: string | null; balance: number };
}

export interface LoyaltyCustomerRow {
  id: string;
  username: string;
  phone: string | null;
  balance: number;
  earned: number;
  lastActivity: string | null;
}

export interface LoyaltyTxn {
  id: string;
  createdAt: string;
  pointsDelta: number;
  type: "earn" | "redeem" | "adjustment";
  hoursPlayed: number | null;
  note: string | null;
  rewardName: string | null;
  fromSession: boolean;
}

export interface LoyaltyCustomer {
  id: string;
  username: string;
  phone: string | null;
  createdAt: string;
  balance: number;
  earned: number;
  redeemed: number;
  transactions: LoyaltyTxn[];
}
