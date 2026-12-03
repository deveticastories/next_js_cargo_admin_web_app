/**
 * Shared TypeScript types for the Cargo Admin panel.
 *
 * These mirror what the backend (`src/backend/models`) actually returns —
 * `id` is the Mongo document id (used for edit/delete API calls); `code`
 * is the human-readable display id (e.g. "SND-0001") the backend
 * auto-generates for most entities (see `withCode` in
 * `src/backend/utils/generateCode.ts`). Screens display `code`, never `id`.
 */

export type Status = "Active" | "Inactive";

export type BillOption = "With Bill" | "Without Bill";

export type BundleType = "Bundle" | "Box" | "CBM" | "KG";

export type ProductType = "Branded" | "Normal";

export type RepackingStatus = "Ready to Ship" | "Repacking Required";

/** Pre-booking's own status flow — starts at "Pending" on creation, moves to "Collected" once the sender's goods are picked up. Distinct from the generic `Status` used elsewhere. */
export type PreBookingStatus = "Pending" | "Collected" | "Canceled";

/** Pickup assign's collection status — "Pending" until bundles are recorded, then "Partially Collected" or "Collected" (all assigned bundles). */
export type PickupStatus = "Pending" | "Partially Collected" | "Collected";

export type PaymentStatus = "Unpaid" | "Paid";

export type PaymentType = "Cash" | "UPI";

/** Common fields shared by most master-data records. */
export interface BaseRecord {
  id: string;
  code: string;
  status?: Status;
}

export interface Employee extends BaseRecord {
  name: string;
  empId: string;
  contact: string;
  bloodGroup?: string;
  /** Name of the cargo-backend `Role` this member is assigned (resolved to its id on write). */
  role: string;
  /** Login email. Optional — an employee without one can't sign in themselves. */
  email?: string;
}

/** Access role an Employee is assigned — cargo-backend's `/roles` module. */
export interface Role extends BaseRecord {
  name: string;
  modules: string[];
}

export interface Sender extends BaseRecord {
  name: string;
  whatsapp: string;
  location: string;
}

export interface Receiver extends BaseRecord {
  name: string;
  whatsapp: string;
  alternativeNo?: string;
  country: string;
  location: string;
  discount?: string;
}

export interface Store extends BaseRecord {
  location: string;
  contact: string;
  inCharge: string;
}

/** A country usable as a delivery partner's From/To route endpoint. */
export interface Country extends BaseRecord {
  name: string;
  /** The country's seeded locations (cargo-backend's `Country.location`) — the only valid picks for a customer's location. */
  locations: string[];
}

/** A product name picked in the Repacking / Package ready packing lists. */
export interface Product extends BaseRecord {
  name: string;
}

/** A fabric picked in the Repacking / Package ready packing lists. */
export interface Fabric extends BaseRecord {
  name: string;
}

/** A unit of measure picked on packing-list product lines. */
export interface Unit extends BaseRecord {
  name: string;
}

export interface DeliveryPartner extends BaseRecord {
  name: string;
  whatsapp: string;
  from?: string;
  toCountry?: string;
  charge?: string;
}

export interface PickupPartner extends BaseRecord {
  name: string;
  whatsapp: string;
}

/** Route-wise price per unit of measure. Mirrors `PricingRoute` in the backend. No active/inactive status. */
export interface PricingRoute {
  id: string;
  code: string;
  from: string;
  to: string;
  uom: string;
  price: string;
}

export interface PickupAssign extends BaseRecord {
  transport: string;
  /** Optional Sender customer name — "" when none was chosen. */
  sender: string;
  /** Optional Receiver customer name — "" when none was chosen. */
  receiver: string;
  lrNo: string;
  bundleCount: number;
  amount: number;
  paymentStatus: PaymentStatus | "";
  pickupStatus: PickupStatus | "";
  /** How many bundles were actually collected — set when `pickupStatus` leaves "Pending". 0 until then. */
  collectedBundle: number;
}

/** A delivery partner + LR number assigned to deliver one booking abroad. Mirrors cargo-backend's `DeliveryAssign`. */
export interface DeliveryAssign extends BaseRecord {
  /** The booking's display code (e.g. "BKG-0007") — picked by code, resolved to its id on save. */
  booking: string;
  /** The booking's Mongo id, for joining to the Bookings list (sender / receiver). */
  bookingRef: string;
  /** Delivery partner name. */
  deliveryPartner: string;
  lrNumber: string;
  /** ISO date string. */
  expectedDeliveryDate: string;
  amount: number;
}

export interface Booking extends BaseRecord {
  sender: string;
  receiver: string;
  /** LR No of the linked Pickup Assign — "" when booked straight with a partner (`pickupPartner`). */
  pickupOption: string;
  /** Pickup Partner name, set when "Pick up via" was a partner — "" otherwise. */
  pickupPartner: string;
  /** How the goods reach the store — only "Pickup Partner" bookings need a partner/assign. */
  pickupVia: "Our Pickup Boy" | "Direct to Store" | "Pickup Partner";
  date: string;
  billOption: BillOption | "";
  bundleCount: number;
  bundleType: BundleType | "";
  productType: ProductType | "";
  repackingStatus: RepackingStatus | "";
  stuffed: boolean;
  /** True once Ready to stuff's "Go to stuffing" has moved it on to the Stuffing screen. */
  sentToStuffing?: boolean;
  /** Only meaningful when `productType` is "Branded" — 0 otherwise. */
  brandHandlingCharge: number;
  /** Only meaningful when `billOption` is "Without Bill" — 0 otherwise. */
  pickupCharge: number;
  /** Only meaningful when `bundleCount` is below 5 — 0 otherwise. */
  bundleHandlingCharge: number;
  /**
   * The real bundle count determined during repacking — set by the
   * Repacking screen's "Confirm" action (how many bundles were actually
   * created there), not editable from the booking form. 0 until repacking
   * has been confirmed at least once. Distinct from `bundleCount`, which is
   * whatever was entered when the booking was first made.
   */
  actualBundle: number;
  /** Sender's location/country, read off the populated customer ref — "" when unknown. */
  senderLocation?: string;
  senderCountry?: string;
  /** Receiver's location/country, read off the populated customer ref — "" when unknown. */
  receiverLocation?: string;
  receiverCountry?: string;
  /** When the booking record was created (server `createdAt`) — the booking time. */
  createdAt?: string;
}

/**
 * A shipment booked in ahead of the full workflow — same as `Booking` except
 * the receiver isn't known yet (no `receiver`) and a `phoneNumber` is
 * captured instead so the sender can be reached.
 */
export interface PreBooking extends Omit<BaseRecord, "status"> {
  sender: string;
  phoneNumber: string;
  pickupOption: string;
  date: string;
  billOption: BillOption | "";
  bundleCount: number;
  bundleType: BundleType | "";
  productType: ProductType | "";
  repackingStatus: RepackingStatus | "";
  /** Starts at "Pending" when the pre-booking is created; moves through Active/Inactive from there. */
  status?: PreBookingStatus;
  stuffed: boolean;
  /** Only meaningful when `productType` is "Branded" — 0 otherwise. */
  brandHandlingCharge: number;
  /** Only meaningful when `billOption` is "Without Bill" — 0 otherwise. */
  pickupCharge: number;
  /** Only meaningful when `bundleCount` is below 5 — 0 otherwise. */
  bundleHandlingCharge: number;
  /** Set by the Repacking screen's "Confirm" action — not editable from the pre-booking form. */
  actualBundle: number;
}

export interface Container extends Omit<BaseRecord, "status"> {
  /** "Stuffed" once bookings have been loaded into it (set by `POST /api/stuffings`). */
  status?: Status | "Stuffed";
  company: string;
  stuffingCode?: string;
  stuffingDate: string;
  cutOffDate?: string;
  etaCok?: string;
  etdCok?: string;
  etaUae?: string;
}

/** A single day-to-day operational spend. Mirrors `DailyExpense` in the backend. No active/inactive status. */
export interface DailyExpense {
  id: string;
  code: string;
  date: string;
  type: string;
  paymentType: PaymentType | "";
  amount: number;
  description?: string;
}

/**
 * An invoice generated on the Invoicing screen (one per booking). Mirrors
 * `Invoice` in cargo-backend — every amount is computed server-side from the
 * booking (India → UAE price for its UOM × repacked bundles, plus its pickup
 * and brand handling charges, minus the receiver's discount).
 */
export interface Invoice {
  id: string;
  /** Invoice number, e.g. "INV-0001". */
  code: string;
  bookingId: string;
  bookingCode: string;
  containerId: string;
  /** Code of the (stuffed) container picked when the invoice was generated. */
  container?: string;
  deliveryPartnerId: string;
  deliveryPartner?: string;
  /** The delivery partner's current charge (cargo-backend includes it in `additionalCharges` and `amount`). */
  deliveryCharge?: number;
  subtotal: number;
  /** Booking's pickup + brand handling charges plus the delivery partner's charge. */
  additionalCharges: number;
  receivableDiscount: number;
  /** Invoice total. */
  amount: number;
  createdAt?: string;
}

export type DeliveryPartnerStatus = "Pending" | "Paid";

/** Money received against an invoice. Mirrors `ReceiptEntry` in the backend. */
export interface ReceiptEntry {
  id: string;
  code: string;
  date: string;
  invoiceId: string;
  invoiceNo: string;
  /** What was still outstanding on the invoice when this receipt was entered. */
  receivableAmount: number;
  receivedAmount: number;
  /** `receivableAmount - receivedAmount`, computed server-side. */
  balanceAmount: number;
  receivedDate: string;
  deliveryPartnerAmount: number;
  deliveryPartnerStatus: DeliveryPartnerStatus;
}

/** One petty-cash fund entry. Balance carries forward automatically. */
/** Who a petty cash fund entry was given to — cargo-backend's `CreditNote.assigned`. */
export type CreditNoteAssigned = "Our Pickup Boy" | "Other";

export interface CreditNoteEntry {
  id: string;
  code: string;
  /** When the entry was added (the backend's `createdAt`). */
  date: string;
  amount: number;
  description?: string;
  assigned: CreditNoteAssigned;
}

/** One row of a booking's packing list (ready-to-ship / repacking). */
export interface BundleLineItem {
  netWeight: string;
  grossWeight: string;
  product: string;
  qty: string;
  unit: string;
  fabric: string;
  description: string;
}

/** A booking's packing list for one bundle. Mirrors the `PackingList` backend model. */
export interface PackingList {
  id: string;
  booking: string;
  bundleNumber: number;
  items: BundleLineItem[];
  /** Set by the Repacking screen's Confirm; empty for lists only ever saved from Ready to ship. */
  repackedBy?: string;
  /** True once saved from the Ready to ship screen. */
  readySaved?: boolean;
  /** Running bundle mark ID (1, 2, 3, ...), derived client-side by `computeBundleMarkIds` (not stored server-side). */
  bundleMarkId?: number;
}

/** One "load these bookings into this container" event. Mirrors `Stuffing` in the backend. */
export interface Stuffing {
  id: string;
  code: string;
  container: string;
  bookings: string[];
  date: string;
}

/** One booking that has arrived at the UAE store after stuffing. Mirrors `UaeStoreLog` in the backend. */
export interface UaeStoreLogEntry {
  id: string;
  booking: string;
  receiver: string;
  bundles: number;
  stuffing: string;
  date: string;
}

/* ---------------------------------------------------------------------- */
/* Generic UI config types (used by Field, DataTable, MasterView)          */
/* ---------------------------------------------------------------------- */

export type FieldType = "text" | "email" | "password" | "number" | "date" | "select" | "textarea" | "search-select";

export interface FieldConfig {
  key: string;
  label: string;
  type?: FieldType;
  options?: string[];
  optionLabels?: Record<string, string>;
  required?: boolean;
  placeholder?: string;
  /** Renders the input read-only — for a value the form computes rather than the user types. */
  disabled?: boolean;
  /** HTML `autocomplete` hint. Password inputs default to "new-password" so the browser never fills a saved login. */
  autoComplete?: string;
  /** MasterView rejects a save whose value matches another loaded record's — shown as "<label> already exists." */
  unique?: boolean;
  /** MasterView runs this on save over the trimmed value; a returned message blocks the save. */
  validate?: (value: string) => string | null;
  /** Rewrites each typed/pasted value before it reaches the form, e.g. to strip disallowed characters. */
  sanitize?: (value: string) => string;
  /** For type "search-select": label on the bottom "Add new X" row, e.g. "Add new country". */
  createLabel?: string;
  /** For type "search-select": called with the currently typed search text when "Add new" is clicked. */
  onCreateNew?: (query: string) => void;
  /** Form keys reset to "" when this field changes — e.g. Country clears its dependent Location. */
  clears?: string[];
}

export interface ColumnConfig<T> {
  key: string;
  label: React.ReactNode;
  render?: (row: T) => React.ReactNode;
}

/** Any record that can be listed/edited by the generic MasterView screen. */
export interface RecordWithId {
  id: string;
}
