"use client";

/**
 * Shared packing-list workspace behind both the "Ready to ship" and
 * "Repacking" screens. `mode` controls which bookings are eligible and
 * which action button appears at the bottom:
 *
 *   - "ready"  → bookings already marked Ready to Ship; "Save" persists the
 *                current bundle's items (repeat per bundle — pick a bundle,
 *                add items, Save, pick the next bundle, ...). The "Added
 *                items" table tracks just the selected booking's saved
 *                bundles (cleared when you switch booking); "Download
 *                ready-to-ship list", next to it, pulls every saved bundle
 *                for that booking and downloads them together as one file.
 *                "Saved packing lists" further below is unrelated to the
 *                current selection — it's every item saved across every
 *                Ready-to-ship booking.
 *   - "repack" → bookings still needing repacking; lets you record the
 *                bundle count after repacking and move it to Ready to ship.
 *
 * The packing list itself is persisted through `/api/packing-lists`
 * (looked up by booking + bundle number, upserted on save) rather than
 * being part of the booking record.
 */

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Copy, Download, Plus, Printer, Save, Undo2, X } from "lucide-react";
import type { Booking, BundleLineItem, ColumnConfig } from "@/types";
import type { ApiCollection } from "@/utils/useApiCollection";
import { ApiError } from "@/utils/apiClient";
import { computeBundleMarkIds, flattenPackage, getAllPackages, getPackageByBooking, nameOf, packageBookingId, upsertBundle } from "@/services/PackageServices";
import { markPackageListAdded } from "@/services/BookingServices";
import { fmtDate } from "@/utils/format";
import { downloadPackingListPdf } from "@/utils/pdf";
import { useCargoData } from "@/components/providers/CargoDataProvider";
import { colors } from "@/utils/colors";
import { Button } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import { Field } from "@/components/ui/Field";
import { SkeletonTable } from "@/components/ui/Skeleton";
import { SearchableSelect } from "@/components/ui/SearchableSelect";
import { BookingRoute } from "@/components/ui/BookingRoute";
import { DetailsBarcode, printBarcodeLabel } from "@/components/ui/Barcode";
import { BundleBarcode, buildBundleDetails, bundleLabelLines, useBundleScan } from "@/components/shared/BundleScan";
import { bundleBarcodeValue } from "@/utils/bundleBarcode";

/** One flattened row of a ready-to-ship packing-list table (both "Added items" and "Saved packing lists"). */
interface SavedItemRow extends BundleLineItem {
  id: string;
  bookingCode: string;
  bundleNumber: number;
  /** Server-assigned bundle mark ID — undefined until the bundle is actually saved (repack: Confirm). */
  bundleMarkId?: number;
  /** Repacking tables only. */
  repackedBy?: string;
}

// The bundle's barcode (`<Booking ID>_<bundle no.>`) stands in for its mark ID — click it for the bundle's details.
const SAVED_ITEM_COLUMNS: ColumnConfig<SavedItemRow>[] = [
  { key: "bookingCode", label: "Booking ID" },
  { key: "bundleNumber", label: "Bundle" },
  { key: "barcode", label: "Barcode", render: (r) => <BundleBarcode bookingCode={r.bookingCode} bundleNumber={r.bundleNumber} /> },
  { key: "product", label: "Product name" },
  { key: "qty", label: "Qty" },
  { key: "unit", label: "Unit" },
  { key: "fabric", label: "Fabric" },
  { key: "netWeight", label: "Net wt (kg)" },
  { key: "grossWeight", label: "Gross wt (kg)" },
  { key: "description", label: "Description" },
];

/** Repacking's "Saved bundle list" table is hidden for now — flip to true to bring it back. */
const SHOW_SAVED_BUNDLE_LIST = false;

/** Repacking's tables add a "Repacked by" column after the shared ones. */
const REPACK_ITEM_COLUMNS: ColumnConfig<SavedItemRow>[] = [
  ...SAVED_ITEM_COLUMNS,
  { key: "repackedBy", label: "Repacked by" },
];

function emptyLine(): BundleLineItem {
  return { netWeight: "", grossWeight: "", product: "", qty: "", unit: "", fabric: "", description: "" };
}

// `required` fields get a "*" on their label and are enforced by `lineError` on Save.
const LINE_COLUMNS: { key: keyof BundleLineItem; label: string; required?: boolean }[] = [
  { key: "netWeight", label: "Net wt (kg)", required: true },
  { key: "grossWeight", label: "Gross wt (kg)", required: true },
  { key: "product", label: "Product name", required: true },
  { key: "qty", label: "Qty", required: true },
  { key: "unit", label: "Unit", required: true },
  { key: "fabric", label: "Fabric" },
  { key: "description", label: "Description" },
];

// Net/gross weight are recorded during repacking and carried into
// ready-to-ship as a starting point, but editable there too. In ready-to-ship,
// only the default first row shows them — a row added afterward via
// "Add item" is a plain product line, with no weight boxes at all.
// Input filtering per field: weights and quantity take whole numbers only; the text fields
// take letters (any language) and spaces plus a few punctuation marks — no digits.
const INTEGER_FIELDS = new Set<keyof BundleLineItem>(["netWeight", "grossWeight", "qty"]);
const sanitizeLineValue = (key: keyof BundleLineItem, val: string) =>
  INTEGER_FIELDS.has(key) ? val.replace(/\D/g, "") : val.replace(/[^\p{L}\p{M} .,\-'&/()]/gu, "");

const WEIGHT_FIELDS = new Set<keyof BundleLineItem>(["netWeight", "grossWeight"]);
const WEIGHT_COLUMNS = LINE_COLUMNS.filter((c) => WEIGHT_FIELDS.has(c.key));
const PRODUCT_COLUMNS = LINE_COLUMNS.filter((c) => !WEIGHT_FIELDS.has(c.key));

export interface BundleWorkspaceProps {
  mode: "ready" | "repack";
  bookings: ApiCollection<Booking>;
}

/** A previously entered packing list that "Copy items from" can prefill the open one with. */
interface CopySource {
  key: string;
  label: string;
  /** Short name for the one-click button / confirmation note, e.g. "Bundle 2" or "BKG-0004 · Bundle 2". */
  shortLabel: string;
  items: BundleLineItem[];
}

const isFilledLine = (l: BundleLineItem) => Boolean(l.product || l.qty || l.unit || l.fabric || l.description);
const toLineItem = ({ netWeight, grossWeight, product, qty, unit, fabric, description }: BundleLineItem): BundleLineItem => ({
  netWeight,
  grossWeight,
  product,
  qty,
  unit,
  fabric,
  description,
});

const bookingLabel = (b?: Booking) => (b ? `${b.code} — ${b.sender} → ${b.receiver}` : "");

export function BundleWorkspace({ mode, bookings }: BundleWorkspaceProps) {
  const { senders, receivers, products, units, fabrics } = useCargoData();
  const router = useRouter();
  const { openBundle } = useBundleScan();
  // Product / Unit / Fabric pick from their master lists; the search's "Add new" row deep-links into
  // that master screen's "add new" form, prefilled with whatever was typed. Inactive units aren't offered.
  const LINE_MASTERS: Partial<Record<keyof BundleLineItem, { options: string[]; href: string; createLabel: string }>> = {
    product: { options: products.items.map((p) => p.name), href: "/admin/products", createLabel: "Add new product" },
    unit: { options: units.items.filter((u) => u.status !== "Inactive").map((u) => u.name), href: "/admin/units", createLabel: "Add new unit" },
    fabric: { options: fabrics.items.map((f) => f.name), href: "/admin/fabrics", createLabel: "Add new fabric" },
  };
  const addMasterFromSearch = (href: string, typedName: string) => {
    const params = new URLSearchParams({ new: "1" });
    if (typedName) params.set("name", typedName);
    router.push(`${href}?${params.toString()}`);
  };
  // The Booking ID dropdown's options — repack mode also excludes bookings already
  // repacked (Confirm has set `actualBundle` at least once). "Complete repacking, move
  // to ready to ship" is currently commented out, so `repackingStatus` alone never flips
  // to "Ready to Ship" from this screen and can't be relied on by itself to tell "still
  // needs repacking" from "already repacked".
  // "Saved bundle list" / "Saved packing lists" scope — deliberately broader than
  // `eligible` above: it must still show a booking's saved bundles after that booking
  // becomes "already repacked" and drops out of the dropdown, not just before.
  // Repack mode also keeps bookings already repacked (`actualBundle` set) — Confirm now moves
  // them on to "Ready to Ship", and their bundles should stay in "Saved bundle list".
  const savedListBookings = bookings.items.filter((b) =>
    mode === "ready" ? b.repackingStatus === "Ready to Ship" : b.repackingStatus === "Repacking Required" || Boolean(b.actualBundle)
  );
  const [bookingId, setBookingId] = useState("");
  const [bundle, setBundle] = useState("1");
  // Repack mode only: the bundle number typed into "Actual bundle" before
  // "Create Bundle" is clicked to make it the active one.
  const [bundleInput, setBundleInput] = useState("1");
  // Repack mode only: bundles "Save" has added to the "Added bundles" list for
  // review, but hasn't yet written to the database — "Confirm" there is what
  // actually persists them (see `confirmBundles`).
  const [stagedBundles, setStagedBundles] = useState<{ bundleNumber: number; items: BundleLineItem[]; bundleMarkId?: number }[]>([]);
  // Repack mode only: true once Confirm has saved the current "Added bundles" — the table stays
  // up (so its packing list PDF can still be downloaded) but Confirm is locked until another
  // bundle is added. Reset on selecting a booking.
  const [confirmed, setConfirmed] = useState(false);
  // Repack mode only: whether the Packing list fields are showing. Hidden
  // until Create Bundle is clicked (selecting a booking alone no longer
  // reveals it), and hidden again after Save (that bundle is done); Create
  // Bundle shows it again, blank, for the next one — so there's never a
  // stray empty form sitting open. Also doubles as the Create Bundle
  // button's own disabled state — it stays disabled while a bundle's
  // packing list is open, re-enabling only once Save closes it.
  const [packingListVisible, setPackingListVisible] = useState(true);
  const [lines, setLines] = useState<BundleLineItem[]>([emptyLine()]);
  const [afterCount, setAfterCount] = useState("");
  const [repackedBy, setRepackedBy] = useState("");
  const [loadingList, setLoadingList] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [savedMessage, setSavedMessage] = useState("");
  // The bundle Save just wrote to the database (both modes) — shown in a popup with its
  // barcode so the employee can print it and stick it on the physical bundle.
  const [markIdPopup, setMarkIdPopup] = useState<{ bundleNumber: number; bundleMarkId?: number; items: BundleLineItem[] } | null>(null);
  // Bundle numbers (per booking code) saved from the Ready to ship screen — what the Bundle dropdown locks.
  const [readySavedBundles, setReadySavedBundles] = useState<Map<string, Set<number>>>(new Map());
  const [savedRows, setSavedRows] = useState<SavedItemRow[]>([]);
  const [loadingSavedRows, setLoadingSavedRows] = useState(false);
  // Ready mode's "Added items" table: this-session only, never written to the database on its own —
  // each Save appends that bundle's items here, and it feeds the ready-to-ship download.
  const [addedItems, setAddedItems] = useState<SavedItemRow[]>([]);
  // Set right after "Copy items from" prefills the open packing list — drives the
  // "Copied from …" note and keeps what was there before, so Undo can put it back.
  const [copyNote, setCopyNote] = useState<{ from: string; count: number; previous: BundleLineItem[] } | null>(null);

  const booking = bookings.items.find((b) => b.id === bookingId);

  // Ready mode also drops a booking once every one of its bundles has been saved from this
  // screen (`readySavedBundles` — repacking's own lists don't count, so a repacked booking still
  // comes through here) — it's done, so it shouldn't be offered again. The currently selected
  // booking is kept so the dropdown doesn't blank out right after its last bundle is saved.
  const eligible = bookings.items.filter((b) =>
    mode === "ready"
      ? b.repackingStatus === "Ready to Ship" &&
        (b.id === bookingId || (readySavedBundles.get(b.code)?.size ?? 0) < Math.max(1, b.actualBundle || b.bundleCount || 1))
      : b.repackingStatus === "Repacking Required" && !b.actualBundle
  );

  /**
   * Every saved packing-list item across every booking eligible for the
   * current mode, flattened into table rows — the actual "get all saved
   * bundles" call (no bookingId filter), feeding "Saved bundle list" (repack)
   * / "Saved packing lists" (ready).
   */
  const loadSavedRows = async () => {
    setLoadingSavedRows(true);
    try {
      const packages = await getAllPackages();
      const markIds = computeBundleMarkIds(packages);
      const scopedBookings = new Map(savedListBookings.map((b) => [b.id, b]));
      const rows: SavedItemRow[] = [];
      // A bundle existing in a Package at all means it was saved — cargo-backend has no
      // separate "draft" state and no readySaved/repack distinction (one packing list per
      // booking, full stop), so unlike the old local store, this no longer distinguishes
      // "saved from Ready to ship" from "saved from Repacking".
      const readySaved = new Map<string, Set<number>>();
      for (const pkg of packages) {
        const forBooking = scopedBookings.get(packageBookingId(pkg));
        if (!forBooking) continue;
        if (!readySaved.has(forBooking.code)) readySaved.set(forBooking.code, new Set());
        for (const bundle of pkg.bundles) readySaved.get(forBooking.code)!.add(bundle.bundleNo);
        flattenPackage(pkg, { products: products.items, units: units.items, fabrics: fabrics.items }, markIds).forEach((row, index) => {
          rows.push({ id: `${pkg._id}-${index}`, bookingCode: forBooking.code, ...row });
        });
      }
      setSavedRows(rows);
      setReadySavedBundles(readySaved);
    } catch {
      setSavedRows([]);
    } finally {
      setLoadingSavedRows(false);
    }
  };

  useEffect(() => {
    // Deferred a tick so the fetch's setState calls land in their own microtask rather than
    // synchronously inside the effect body (same pattern as `useApiCollection`).
    // Depends on `bookings.items`, not just `mode`: on first mount `CargoDataProvider`'s own
    // bookings fetch is still in flight, so `bookings.items` is `[]` and every packing list
    // would get filtered out (see `loadSavedRows`) — this re-runs once it actually arrives,
    // instead of the table sitting empty until the next Save/Download.
    queueMicrotask(() => {
      loadSavedRows();
    });
    // `loadSavedRows` itself is intentionally left out — it's redefined every render (not
    // memoized), so including it here would refire this on every render instead of only
    // when `mode` or the bookings list actually changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, bookings.items]);

  const loadLines = async (id: string, bundleNo: string) => {
    setLoadingList(true);
    try {
      const pkg = await getPackageByBooking(id);
      const match = pkg?.bundles.find((b) => b.bundleNo === Number(bundleNo));
      setLines(
        match?.products.length
          ? match.products.map((p) => ({
              netWeight: String(match.netWeight ?? ""),
              grossWeight: String(match.grossWeight ?? ""),
              product: nameOf(p.product, products.items),
              qty: String(p.quantity ?? ""),
              unit: nameOf(p.unit, units.items),
              fabric: nameOf(p.fabric, fabrics.items),
              description: p.description ?? "",
            }))
          : [emptyLine()]
      );
    } catch {
      setLines([emptyLine()]);
    } finally {
      setLoadingList(false);
    }
  };

  const selectBooking = async (id: string) => {
    setBookingId(id);
    setCopyNote(null);
    setError("");
    setSavedMessage("");
    // Clear the Added items table right away — it reloads scoped to the newly
    // selected booking below, instead of lingering with the previous booking's rows.
    setAddedItems([]);
    // Unconfirmed bundles are scoped to whichever booking was open — starting fresh
    // matches "Added bundles" starting out empty for a newly selected booking.
    setStagedBundles([]);
    setConfirmed(false);
    setRepackedBy("");
    // Repack mode: the Packing list fields stay hidden until Create Bundle is
    // clicked. Ready mode ignores this flag (its list always renders), so
    // leaving it true there changes nothing.
    setPackingListVisible(mode !== "repack");
    const b = bookings.items.find((x) => x.id === id);
    // "Actual bundle" (repack mode) starts out at the bundle count entered when the
    // booking was made, instead of always "1".
    const initialBundle = b ? String(b.bundleCount || 1) : "1";
    if (mode === "repack") {
      // Repack mode numbers bundles by creation order (1, 2, 3, ...) — see `createBundle` —
      // so only "Actual bundle" shows the booking's original count.
      setBundle("1");
    } else {
      // Ready mode opens the first bundle that isn't saved yet — never an already-saved one.
      const saved = b ? readySavedBundles.get(b.code) : undefined;
      const count = Math.max(1, Number(b?.bundleCount || 1));
      const firstUnsaved = Array.from({ length: count }, (_, i) => i + 1).find((n) => !saved?.has(n));
      setBundle(firstUnsaved ? String(firstUnsaved) : "");
      setPackingListVisible(Boolean(firstUnsaved));
    }
    setBundleInput(initialBundle);
    // "Bundle count" starts at 0 — no bundle has actually been created yet (the
    // packing list itself is still hidden until Create Bundle is clicked). Each
    // Create Bundle click below bumps it by 1, so it reads 1 after the first
    // click, 2 after the second, and so on.
    setAfterCount("0");
    // Packing list starts empty on selecting a booking, even if that bundle number
    // already has saved items — "Create Bundle" is what loads an existing bundle's list.
    setLines([emptyLine()]);
    // "Added items" (ready mode) is this-session and scoped to the selected booking — start it fresh.
    setAddedItems([]);
  };
  const selectBundle = async (n: string) => {
    if (!n) {
      // Placeholder ("Choose a bundle") — nothing selected yet.
      setBundle("");
      setPackingListVisible(false);
      setSavedMessage("");
      return;
    }
    // Ready mode hides the Packing list after Save — picking a bundle brings it back.
    setPackingListVisible(true);
    setBundle(n);
    setCopyNote(null);
    setSavedMessage("");
    // Ready mode always opens a bundle blank — never pre-filled from a previously saved
    // list (e.g. the one Repacking recorded). Repack mode's Create Bundle loads it.
    if (mode === "ready") {
      setLines([emptyLine()]);
      return;
    }
    await loadLines(bookingId, n);
  };

  /**
   * Repack mode's "Create Bundle" button — bumps "Bundle count" by 1 ("Bundle
   * count" starts at 0 on selecting a booking) and opens the packing list for
   * a bundle numbered by that count, so bundles in "Added bundles" read
   * Bundle 1, Bundle 2, Bundle 3, ... in the order they were created.
   */
  const createBundle = async () => {
    if (!bookingId) return;
    const next = String(Number(afterCount || 0) + 1);
    await selectBundle(next);
    setAfterCount(next);
    setPackingListVisible(true);
  };

  const updateLine = (index: number, key: keyof BundleLineItem, rawVal: string) => {
    // Product / Unit / Fabric come from their master lists as-is — only typed input is filtered.
    const val = LINE_MASTERS[key] ? rawVal : sanitizeLineValue(key, rawVal);
    setLines(lines.map((l, i) => (i === index ? { ...l, [key]: val } : l)));
    setSavedMessage("");
  };
  const addLine = () => {
    setLines([...lines, emptyLine()]);
    setSavedMessage("");
  };

  // cargo-backend requires a real Product and Unit on every product line it stores — a line with any
  // other field filled in (qty, fabric, description) but no product or unit picked can't be saved.
  // Net/gross weight are per bundle (entered on the first item card only) and also required, so a
  // bundle can never be saved with blank weights.
  const lineError = (bundleLines: BundleLineItem[]) => {
    const filled = bundleLines.filter((l) => l.product || l.qty || l.unit || l.fabric || l.description);
    const net = Number(bundleLines[0]?.netWeight);
    const gross = Number(bundleLines[0]?.grossWeight);
    if (!(net > 0)) return "Net weight (kg) is required.";
    if (!(gross > 0)) return "Gross weight (kg) is required.";
    if (gross < net) return "Gross weight can't be less than net weight.";
    if (filled.length === 0) return "Add at least one item to the packing list before saving.";
    if (filled.some((l) => !l.product)) return "Each item needs a product selected.";
    if (filled.some((l) => !(Number(l.qty) > 0))) return "Each item needs a quantity.";
    if (filled.some((l) => !l.unit)) return "Each item needs a unit selected.";
    return "";
  };

  /**
   * Upserts one bundle into the booking's Package (creating it on the first bundle ever saved),
   * then re-derives that bundle's global "bundle mark ID" (see `computeBundleMarkIds` —
   * cargo-backend has no such field, it's derived from every bundle's real Mongo `_id`).
   */
  const saveBundle = async (bundleNumber: number, bundleLines: BundleLineItem[], opts: { repackedBy?: string } = {}) => {
    const bundleProducts = bundleLines
      .filter((l) => l.product || l.qty || l.unit || l.fabric || l.description)
      .map((l) => ({
        productId: products.items.find((p) => p.name === l.product)?.id ?? "",
        quantity: Number(l.qty) || 1,
        unitId: units.items.find((u) => u.name === l.unit)?.id ?? "",
        fabricId: fabrics.items.find((f) => f.name === l.fabric)?.id,
        description: l.description || undefined,
      }));
    const pkg = await upsertBundle(
      bookingId,
      { bundleNumber, netWeight: Number(bundleLines[0]?.netWeight) || 0, grossWeight: Number(bundleLines[0]?.grossWeight) || 0, products: bundleProducts },
      opts
    );
    const savedBundle = pkg.bundles.find((b) => b.bundleNo === bundleNumber);
    const markIds = computeBundleMarkIds(await getAllPackages());
    return { bundleMarkId: savedBundle?._id ? markIds.get(savedBundle._id) : undefined, totalBundles: pkg.bundles.length };
  };

  const persistLines = () => saveBundle(Number(bundle), lines);

  /** Writes each given bundle to the database (used by both "Confirm" and "Complete repacking"). */
  const persistStagedBundles = async (bundlesToSave: { bundleNumber: number; items: BundleLineItem[] }[]) => {
    const markIds = new Map<number, number | undefined>();
    for (const b of bundlesToSave) {
      const saved = await saveBundle(b.bundleNumber, b.items, { repackedBy: repackedBy.trim() });
      markIds.set(b.bundleNumber, saved.bundleMarkId);
    }
    setStagedBundles((prev) => prev.map((b) => (markIds.has(b.bundleNumber) ? { ...b, bundleMarkId: markIds.get(b.bundleNumber) } : b)));
  };

  /**
   * The "Save" button. In ready mode it persists the active bundle's packing
   * list directly, same as always. In repack mode it also writes the bundle to
   * the database right away — so its real bundle mark ID is known and shown in a
   * popup for the employee to write on the bundle — then adds it to "Added
   * bundles" and clears the Packing list fields for the next one. "Confirm" in
   * that panel still finalizes the booking (bundle count, Repacked by, Package Ready).
   */
  const saveItems = async () => {
    setCopyNote(null);
    if (mode === "repack") {
      const invalid = lineError(lines);
      if (invalid) {
        setSavedMessage("");
        setError(invalid);
        return;
      }
      const bundleNumber = Number(bundle);
      setSaving(true);
      setError("");
      setSavedMessage("");
      let bundleMarkId: number | undefined;
      try {
        // Repacked by is only required at Confirm — don't overwrite a saved one with a blank.
        ({ bundleMarkId } = await saveBundle(bundleNumber, lines, repackedBy.trim() ? { repackedBy: repackedBy.trim() } : {}));
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "Failed to save the bundle.");
        return;
      } finally {
        setSaving(false);
      }
      setStagedBundles((prev) =>
        [...prev.filter((b) => b.bundleNumber !== bundleNumber), { bundleNumber, items: lines, bundleMarkId }].sort(
          (a, b) => a.bundleNumber - b.bundleNumber
        )
      );
      setMarkIdPopup({ bundleNumber, bundleMarkId, items: lines });
      setConfirmed(false);
      setSavedMessage(`Saved Bundle ${bundle} (barcode ${bundleBarcodeValue(booking?.code ?? "", bundleNumber)}) — click Confirm once every bundle is done.`);
      setLines([emptyLine()]);
      // Hide the Packing list fields — that bundle is done. "Create Bundle"
      // (below) brings them back, blank, for the next one.
      setPackingListVisible(false);
      // Advance the active bundle number (what Save tags the staged entry with) so the next
      // Save creates the next bundle instead of overwriting this one. "Actual bundle" itself
      // stays put — only "Bundle count" moves as bundles are created.
      const nextBundle = String(bundleNumber + 1);
      setBundle(nextBundle);
      return;
    }
    const filledCount = lines.filter((l) => l.product || l.qty || l.unit || l.fabric || l.description).length;
    if (filledCount === 0) {
      setSavedMessage("");
      setError("Add at least one item to the packing list before saving.");
      return;
    }
    const invalid = lineError(lines);
    if (invalid) {
      setSavedMessage("");
      setError(invalid);
      return;
    }
    setSaving(true);
    setError("");
    setSavedMessage("");
    try {
      const saved = await persistLines();
      setSavedMessage(
        `Saved ${filledCount} item${filledCount === 1 ? "" : "s"} for Bundle ${bundle} (barcode ${bundleBarcodeValue(booking?.code ?? "", Number(bundle))}).`
      );
      // Add this bundle's items to "Added items" (replacing any earlier Save of the same bundle).
      const bundleNumber = Number(bundle);
      const newRows: SavedItemRow[] = lines
        .filter((l) => l.product || l.qty || l.unit || l.fabric || l.description)
        .map((l, index) => ({ id: `${bookingId}-${bundleNumber}-${index}`, bookingCode: booking?.code ?? bookingId, bundleNumber, bundleMarkId: saved.bundleMarkId, ...l }));
      setAddedItems((prev) => [...prev.filter((r) => r.bundleNumber !== bundleNumber), ...newRows].sort((x, y) => x.bundleNumber - y.bundleNumber));
      setMarkIdPopup({ bundleNumber, bundleMarkId: saved.bundleMarkId, items: lines });
      // Every bundle of the booking now has a saved packing list — tell the backend too.
      if (booking && saved.totalBundles >= Math.max(1, booking.actualBundle || booking.bundleCount || 1)) {
        await markPackageListAdded(bookingId).catch(() => {});
      }
      // The entered packing list is saved, so clear the form for the next entry.
      setLines([emptyLine()]);
      // Hide the Packing list until another bundle is selected.
      setPackingListVisible(false);
      // Reset the Bundle dropdown back to its placeholder rather than pre-selecting the next
      // unsaved bundle: since the <select>'s value wouldn't actually change, picking that same
      // bundle again fires no onChange event, so the fields would never reappear — most
      // noticeably on the last remaining bundle, where there's no other value to pick first.
      setBundle("");
      await loadSavedRows();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save the packing list.");
    } finally {
      setSaving(false);
    }
  };

  /**
   * "Added bundles" panel's "Confirm" button (repack mode) — writes every
   * staged bundle's packing list to the database, updates the booking's own
   * `bundleCount` and `actualBundle` to match however many the user actually
   * created (not whatever "Bundle count" happens to say) — `actualBundle` is
   * what the Bookings table shows, `bundleCount` is also kept in sync since
   * Ready to ship's own bundle picker still reads it — then refreshes "Saved
   * bundle list" below from the server so the just-confirmed bundles show up.
   */
  const confirmBundles = async () => {
    if (!bookingId || stagedBundles.length === 0) return;
    if (!repackedBy.trim()) {
      setSavedMessage("");
      setError("Enter who repacked these bundles (Repacked by) before confirming.");
      return;
    }
    setSaving(true);
    setError("");
    setSavedMessage("");
    try {
      const confirmedCount = stagedBundles.length;
      await persistStagedBundles(stagedBundles);
      // `actualBundle` isn't sent — cargo-backend derives it (`bundle`) from `bundleCount` +
      // `packingStatus` itself (see `bookingService.editBooking`).
      await bookings.update(bookingId, { bundleCount: confirmedCount, repackingStatus: "Ready to Ship" });
      // Every bundle now has a saved packing list (Package list status "Added"), so the booking is Package Ready.
      await markPackageListAdded(bookingId).catch(() => {});
      setAfterCount(String(confirmedCount));
      setSavedMessage(`Confirmed and saved ${confirmedCount} bundle${confirmedCount === 1 ? "" : "s"}.`);
      // "Added bundles" (and Repacked by) stay as they are after Confirm so the packing list
      // PDF can still be downloaded — they only clear on leaving the screen or picking another booking.
      setConfirmed(true);
      await loadSavedRows();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save the bundles.");
    } finally {
      setSaving(false);
    }
  };

  /** "Download packing list" on both screens — the Added bundles (repack) / Added items (ready) rows as a PDF, one row-spanned block per bundle. */
  const downloadPackingListAsPdf = async () => {
    // Repack mode prints its staged bundles; ready mode prints the "Added items" rows grouped by bundle.
    const source =
      mode === "repack"
        ? stagedBundles
        : [...new Set(addedItems.map((r) => r.bundleNumber))].map((n) => {
            const items = addedItems.filter((r) => r.bundleNumber === n);
            return { bundleNumber: n, bundleMarkId: items[0]?.bundleMarkId, items };
          });
    if (!booking || source.length === 0) return;
    // Same as the app: the party's location and WhatsApp number.
    const partyOf = (name: string, kind: "sender" | "receiver") => {
      const found = (kind === "sender" ? senders.items : receivers.items).find((p) => p.name === name);
      const location = (kind === "sender" ? booking.senderLocation : booking.receiverLocation) || found?.location || "";
      return { name, lines: [location, found?.whatsapp ? `Ph: ${found.whatsapp}` : ""] };
    };
    setError("");
    try {
      await downloadPackingListPdf(`${booking.code}-packing-list.pdf`, {
        lrNo: booking.code,
        bookingDate: fmtDate(booking.date),
        sender: partyOf(booking.sender, "sender"),
        receiver: partyOf(booking.receiver, "receiver"),
        bundles: [...source]
          .sort((a, b) => a.bundleNumber - b.bundleNumber)
          .map((b) => ({
            bundleNo: b.bundleNumber,
            items: b.items
              .filter((i) => i.product || i.qty || i.unit || i.fabric || i.description)
              .map((i) => ({
                product: [i.product, i.fabric].filter(Boolean).join(" - "),
                qty: [i.qty, i.unit].filter(Boolean).join(" "),
              })),
          })),
      });
    } catch {
      setError("Failed to generate the packing list PDF.");
    }
  };

  // Its button is commented out below (per request) — kept here for when it comes back.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const completeRepacking = async () => {
    if (!afterCount || !repackedBy) {
      alert("Enter the bundle count after repacking and who repacked it.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      // Persist every staged bundle plus whatever's currently open (in case it
      // wasn't explicitly saved yet) — Complete repacking shouldn't leave any
      // reviewed-but-unconfirmed bundle behind.
      const bundleNumber = Number(bundle);
      await persistStagedBundles([
        ...stagedBundles.filter((b) => b.bundleNumber !== bundleNumber),
        { bundleNumber, items: lines },
      ]);
      setStagedBundles([]);
      await bookings.update(bookingId, { repackingStatus: "Ready to Ship", bundleCount: Number(afterCount) });
      setBookingId("");
      setBundle("1");
      setLines([emptyLine()]);
      setAfterCount("");
      setRepackedBy("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to complete repacking.");
    } finally {
      setSaving(false);
    }
  };

  const bundleCountOf = booking ? Number(booking.bundleCount || 1) : 0;
  const bundleOptions = Array.from({ length: bundleCountOf || 1 }, (_, i) => String(i + 1));
  // Ready mode: bundles that already have a saved packing list — shown greyed out and can't be picked again.
  const savedBundleNumbers = mode === "ready" && booking ? readySavedBundles.get(booking.code) : undefined;
  const isBundleSaved = (n: string) => Boolean(savedBundleNumbers?.has(Number(n)));
  // Ready mode: the selected bundle turned out to be saved already (e.g. picked before the saved
  // list finished loading) — treat it as unselected so its packing list can't be filled in again.
  const selectedBundleSaved = mode === "ready" && isBundleSaved(bundle);
  const showPackingList = packingListVisible && !selectedBundleSaved;

  /**
   * Repack mode's "Added bundles" rows — a this-session staging area only, not
   * a saved-history view: purely what's in `stagedBundles`, nothing fetched
   * server-side. Starts empty for a newly selected booking and stays after
   * Confirm writes it to the database (so it can still be downloaded).
   */
  // Every bundle saved for the selected booking so far, with its mark ID — the popup's summary list.
  const savedBundleMarks: { bundleNumber: number; bundleMarkId?: number }[] =
    mode === "repack"
      ? stagedBundles
      : [...new Map(addedItems.map((r) => [r.bundleNumber, { bundleNumber: r.bundleNumber, bundleMarkId: r.bundleMarkId }])).values()];

  const stagedRows: SavedItemRow[] = stagedBundles
    .flatMap((b) =>
      b.items
        .filter((item) => item.product || item.qty || item.unit || item.fabric || item.description)
        .map((item, index) => ({
          id: `staged-${b.bundleNumber}-${index}`,
          bookingCode: booking?.code ?? bookingId,
          bundleNumber: b.bundleNumber,
          bundleMarkId: b.bundleMarkId,
          repackedBy,
          ...item,
        }))
    )
    .sort((a, b) => a.bundleNumber - b.bundleNumber);

  /**
   * Earlier packing lists the open one can be copied from — many bundles share the same
   * items, so re-typing them is wasted effort. This booking's bundles from this session
   * come first (newest first), then every saved packing list (this booking and others).
   */
  const copySources: CopySource[] = (() => {
    const sources = new Map<string, CopySource>();
    const add = (bookingCode: string, bundleNumber: number, items: BundleLineItem[]) => {
      const key = `${bookingCode}#${bundleNumber}`;
      const filled = items.filter(isFilledLine);
      // Skip empty lists and the bundle that's open right now — copying it onto itself does nothing.
      if (sources.has(key) || filled.length === 0) return;
      if (bookingCode === booking?.code && String(bundleNumber) === bundle) return;
      const sameBooking = bookingCode === booking?.code;
      const shortLabel = sameBooking ? `Bundle ${bundleNumber}` : `${bookingCode} · Bundle ${bundleNumber}`;
      const products = [...new Set(filled.map((l) => l.product).filter(Boolean))];
      const preview = products.slice(0, 3).join(", ") + (products.length > 3 ? ", …" : "");
      sources.set(key, {
        key,
        shortLabel,
        label: `${sameBooking ? `${bookingCode} · Bundle ${bundleNumber} (this booking)` : shortLabel} — ${filled.length} item${filled.length === 1 ? "" : "s"}${preview ? `: ${preview}` : ""}`,
        items: items.map(toLineItem),
      });
    };
    const groupRows = (rows: SavedItemRow[]) => {
      const groups = new Map<string, { bookingCode: string; bundleNumber: number; items: BundleLineItem[] }>();
      for (const r of rows) {
        const key = `${r.bookingCode}#${r.bundleNumber}`;
        if (!groups.has(key)) groups.set(key, { bookingCode: r.bookingCode, bundleNumber: r.bundleNumber, items: [] });
        groups.get(key)!.items.push(toLineItem(r));
      }
      return [...groups.values()];
    };
    if (booking) {
      const session =
        mode === "repack"
          ? stagedBundles.map((b) => ({ bookingCode: booking.code, bundleNumber: b.bundleNumber, items: b.items }))
          : groupRows(addedItems);
      [...session].sort((a, b) => b.bundleNumber - a.bundleNumber).forEach((b) => add(b.bookingCode, b.bundleNumber, b.items));
    }
    const saved = groupRows(savedRows);
    // This booking's saved bundles before other bookings', then newest booking/bundle first.
    saved
      .sort((a, b) =>
        Number(b.bookingCode === booking?.code) - Number(a.bookingCode === booking?.code) ||
        b.bookingCode.localeCompare(a.bookingCode) ||
        b.bundleNumber - a.bundleNumber
      )
      .forEach((b) => add(b.bookingCode, b.bundleNumber, b.items));
    return [...sources.values()];
  })();
  // The one-click "Copy Bundle N" shortcut: the most recent bundle of the booking that's open.
  const lastBundleSource = copySources.find((src) => src.key.startsWith(`${booking?.code}#`));

  const copyFrom = (key: string) => {
    const source = copySources.find((src) => src.key === key);
    if (!source) return;
    setCopyNote({ from: source.shortLabel, count: source.items.filter(isFilledLine).length, previous: lines });
    // Fresh objects, so editing the copy never touches the bundle it came from.
    setLines(source.items.map((l) => ({ ...l })));
    setError("");
    setSavedMessage("");
  };
  const undoCopy = () => {
    if (!copyNote) return;
    setLines(copyNote.previous);
    setCopyNote(null);
  };

  const selectedBooking = bookings.items.find((b) => b.id === bookingId);
  // The just-saved bundle's full details — what the popup's barcode (and printed label) holds.
  const popupDetails =
    markIdPopup && booking
      ? buildBundleDetails(
          booking,
          markIdPopup.bundleNumber,
          {
            bundleMarkId: markIdPopup.bundleMarkId,
            netWeight: markIdPopup.items[0]?.netWeight,
            grossWeight: markIdPopup.items[0]?.grossWeight,
            items: markIdPopup.items,
          },
          senders.items,
          receivers.items
        )
      : null;

  return (
    <>
      <div className="cc-card" style={{ padding: 18 }}>
        {/* Sender → receiver with their places, like the mobile packing workspace. */}
        {selectedBooking && (
          <div className="cc-route-summary">
            <BookingRoute booking={selectedBooking} senders={senders.items} receivers={receivers.items} />
          </div>
        )}
        <div className="cc-grid-2" style={{ marginBottom: 16 }}>
          <SearchableSelect
            label="Booking ID"
            placeholder="Choose a booking"
            value={bookingLabel(bookings.items.find((b) => b.id === bookingId))}
            options={eligible.map(bookingLabel)}
            onChange={(label) => {
              const picked = eligible.find((b) => bookingLabel(b) === label);
              if (picked) selectBooking(picked.id);
            }}
          />
          {mode === "repack" ? (
            // Hidden until a booking is chosen — there's nothing to bundle before that.
            bookingId && (
            <div className="cc-field">
              <label>Actual bundle</label>
              <div style={{ display: "flex", gap: 8 }}>
                {/* Display-only — the bundle number itself advances automatically
                    (selecting a booking, then each Save), Create Bundle just opens
                    whatever count is currently shown here. */}
                <input type="number" min="1" value={bundleInput} disabled style={{ flex: 1 }} />
                <Button
                  onClick={createBundle}
                  disabled={!bookingId || !bundleInput || packingListVisible}
                  title={packingListVisible ? "Save the open packing list before creating the next bundle" : undefined}
                >
                  <Plus size={14} /> Create Bundle
                </Button>
              </div>
            </div>
            )
          ) : (
            // Hidden until a booking is chosen, same as repack mode's Actual bundle.
            bookingId && (
            <div className="cc-field">
              <label>Bundle</label>
              <select value={selectedBundleSaved ? "" : bundle} onChange={(e) => selectBundle(e.target.value)}>
                <option value="">Choose a bundle</option>
                {bundleOptions.map((n) => (
                  <option key={n} value={n} disabled={isBundleSaved(n)} style={isBundleSaved(n) ? { color: "#9ca3af", opacity: 0.5 } : undefined}>
                    Bundle {n}
                    {isBundleSaved(n) ? " (saved)" : ""}
                  </option>
                ))}
              </select>
            </div>
            )
          )}
        </div>

        {error && <div className="cc-alert-error" style={{ marginBottom: 12 }}>{error}</div>}
        {savedMessage && !(mode === "ready" && !packingListVisible) && <div className="cc-alert-success" style={{ marginBottom: 12 }}>{savedMessage}</div>}

        {bookingId ? (
          loadingList ? (
            <SkeletonTable columns={LINE_COLUMNS.length + 1} rows={3} />
          ) : (
            <>
              {showPackingList ? (
                <>
                  <div className="cc-packing-head">
                    <div className="cc-mini-label" style={{ marginBottom: 0 }}>
                      Packing list{bundle ? ` — Bundle ${bundle}` : ""}
                    </div>
                    {copySources.length > 0 && (
                      <div className="cc-packing-copy">
                        {lastBundleSource && (
                          <Button onClick={() => copyFrom(lastBundleSource.key)} title={`Fill this packing list with ${lastBundleSource.label}`}>
                            <Copy size={14} /> Copy {lastBundleSource.shortLabel}
                          </Button>
                        )}
                        <div className="cc-packing-copy-select">
                          <SearchableSelect
                            label={lastBundleSource ? "Or copy items from" : "Copy items from"}
                            placeholder="Pick a previous packing list"
                            value=""
                            options={copySources.map((src) => src.key)}
                            optionLabels={Object.fromEntries(copySources.map((src) => [src.key, src.label]))}
                            onChange={copyFrom}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                  {copyNote && (
                    <div className="cc-note-box" style={{ marginBottom: 12, alignItems: "center" }}>
                      <Copy size={15} style={{ flexShrink: 0 }} />
                      <span style={{ flex: 1 }}>
                        Copied {copyNote.count} item{copyNote.count === 1 ? "" : "s"} from <b>{copyNote.from}</b> — review and edit, then save.
                      </span>
                      <Button size="sm" variant="ghost" onClick={undoCopy}>
                        <Undo2 size={14} /> Undo
                      </Button>
                    </div>
                  )}
                  {/* Same layout in both modes: net/gross weight on top (default first row
                      only) and the product fields below. "Add item" now sits next to Save
                      below, instead of in a header row above the list. */}
                  {lines.map((line, index) => {
                    const isDefaultRow = index === 0;
                    return (
                      <div className="cc-line-item-card" key={index}>
                        {isDefaultRow && (
                          <div className="cc-line-item-weights">
                            {WEIGHT_COLUMNS.map((c) => (
                              <div className="cc-line-field" key={c.key}>
                                <label>
                                  {c.label}
                                  {c.required ? " *" : ""}
                                </label>
                                <input
                                  className="cc-line-input"
                                  value={line[c.key]}
                                  inputMode="numeric"
                                  onChange={(e) => updateLine(index, c.key, e.target.value)}
                                />
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="cc-line-item-products">
                          {PRODUCT_COLUMNS.map((c) => {
                            const master = LINE_MASTERS[c.key];
                            return master ? (
                              <div className="cc-line-field" key={c.key}>
                                <SearchableSelect
                                  label={c.required ? `${c.label} *` : c.label}
                                  placeholder={`Choose ${c.label.toLowerCase()}`}
                                  value={line[c.key]}
                                  options={master.options}
                                  onChange={(v) => updateLine(index, c.key, v)}
                                  createLabel={master.createLabel}
                                  onCreateNew={(q) => addMasterFromSearch(master.href, q)}
                                />
                              </div>
                            ) : (
                            <div className="cc-line-field" key={c.key}>
                              <label>
                                {c.label}
                                {c.required ? " *" : ""}
                              </label>
                              <input
                                className="cc-line-input"
                                value={line[c.key]}
                                inputMode={INTEGER_FIELDS.has(c.key) ? "numeric" : "text"}
                                onChange={(e) => updateLine(index, c.key, e.target.value)}
                              />
                            </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}

                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
                    <Button onClick={addLine}>
                      <Plus size={14} /> Add item
                    </Button>
                    <Button variant="primary" onClick={saveItems} loading={saving}>
                      {!saving && <Save size={15} />} {saving ? "Saving…" : "Save packing list"}
                    </Button>
                  </div>
                </>
              ) : (
                // Repack mode, before the first Create Bundle click (or right after a Save,
                // when that bundle's fields are done with) — stays out of the way until
                // Create Bundle brings the (blank) packing list fields in.
                <div className="cc-empty">
                  {mode === "ready" && savedMessage && (
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6, marginBottom: 6, fontWeight: 600, color: colors.success }}>
                      <CheckCircle2 size={18} /> {savedMessage}
                    </div>
                  )}
                  {mode === "ready"
                    ? "Select another bundle above to add its packing list."
                    : "Enter a bundle number and click Create Bundle above to open its packing list."}
                </div>
              )}

              {mode === "repack" && (
                <>
                  <div className="cc-grid-2" style={{ marginTop: 12 }}>
                    <Field
                      field={{ key: "afterCount", label: "Bundle count", type: "number", disabled: true }}
                      value={afterCount}
                      onChange={(_, v) => setAfterCount(v)}
                    />
                    <Field
                      field={{ key: "repackedBy", label: "Repacked by", required: true, placeholder: "Who repacked these bundles?" }}
                      value={repackedBy}
                      onChange={(_, v) => setRepackedBy(sanitizeLineValue("description", v))}
                      error={stagedBundles.length > 0 && !repackedBy.trim() ? "Repacked by is required before you can confirm." : null}
                    />
                  </div>
                  <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 16, paddingTop: 16, borderTop: "1px solid var(--border, rgba(128,128,128,0.25))" }}>
                    <Button
                      variant="primary"
                      onClick={confirmBundles}
                      loading={saving}
                      disabled={!bookingId || stagedBundles.length === 0 || !repackedBy.trim() || confirmed}
                      title={confirmed ? "Already confirmed — add another bundle to confirm again" : stagedBundles.length === 0 ? "Save a bundle above first" : !repackedBy.trim() ? "Fill in Repacked by first" : "Save every listed bundle to the database"}
                    >
                      {!saving && <CheckCircle2 size={15} />} {saving ? "Saving…" : confirmed ? "Confirmed" : "Confirm"}
                    </Button>
                  </div>
                  {/* Commented out per request — button hidden, `completeRepacking` kept for when it comes back.
                  <div style={{ display: "flex", justifyContent: "flex-end" }}>
                    <Button variant="primary" onClick={completeRepacking} loading={saving}>
                      {!saving && <CheckCircle2 size={15} />} {saving ? "Saving…" : "Complete repacking, move to ready to ship"}
                    </Button>
                  </div>
                  */}
                </>
              )}
            </>
          )
        ) : (
          <div className="cc-empty">Choose a booking above to build its packing list.</div>
        )}
      </div>

      <div className="cc-card" style={{ padding: 18, marginTop: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, marginBottom: 14 }}>
          <div>
            <div className="cc-panel-title" style={{ marginBottom: 4 }}>
              {mode === "repack" ? "Added bundles" : "Added items"}
            </div>
            <div className="cc-panel-desc">
              {mode === "repack"
                ? "Bundles saved for this booking — click Confirm once every bundle is done to update the booking."
                : "Items saved for the selected booking, across its bundles — pick a bundle, save, pick the next, and it builds up here."}
            </div>
          </div>
          {mode === "repack" && (
            <Button
              variant="primary"
              onClick={downloadPackingListAsPdf}
              disabled={!bookingId || stagedBundles.length === 0}
              title={!bookingId ? "Choose a booking above first" : stagedBundles.length === 0 ? "Save a bundle above first" : "Download the added bundles as a PDF"}
            >
              <Download size={15} /> Download packing list
            </Button>
          )}
          {mode === "ready" && (
            <Button
              variant="primary"
              onClick={downloadPackingListAsPdf}
              disabled={!bookingId || addedItems.length === 0}
              title={!bookingId ? "Choose a booking above first" : addedItems.length === 0 ? "Save a packing list above first" : "Download the added items as a PDF"}
            >
              <Download size={15} /> Download packing list
            </Button>
          )}
        </div>
        {mode === "repack" ? (
          // Local staging data — no fetch involved, so no loading skeleton needed.
          <DataTable
            columns={REPACK_ITEM_COLUMNS}
            rows={stagedRows}
            emptyText={bookingId ? "Nothing added yet — save a bundle above." : "Choose a booking above to see its added items here."}
          />
        ) : (
          <DataTable
            columns={SAVED_ITEM_COLUMNS}
            rows={addedItems}
            emptyText={bookingId ? "Nothing saved yet — save a packing list above." : "Choose a booking above to see its added items here."}
          />
        )}
      </div>

      {/* Hidden in both modes for now — `savedRows` is still loaded for the Booking ID dropdown's "done" check. */}
      {SHOW_SAVED_BUNDLE_LIST && mode === "repack" && (
        <div className="cc-card" style={{ padding: 18, marginTop: 16 }}>
          <div className="cc-panel-title" style={{ marginBottom: 4 }}>
            {mode === "repack" ? "Saved bundle list" : "Saved packing lists"}
          </div>
          <div className="cc-panel-desc" style={{ marginBottom: 14 }}>
            Every bundle actually saved to the database so far, across every {mode === "repack" ? "Repacking-required" : "Ready-to-ship"} booking
            — fetched fresh from the server, not just this session&apos;s view.
          </div>
          {loadingSavedRows ? (
            <SkeletonTable columns={REPACK_ITEM_COLUMNS.length} rows={4} />
          ) : (
            <DataTable
              columns={mode === "repack" ? REPACK_ITEM_COLUMNS : SAVED_ITEM_COLUMNS}
              rows={savedRows}
              emptyText={mode === "repack" ? "Nothing confirmed yet — click Confirm above." : "Nothing saved yet — save or download a packing list above."}
            />
          )}
        </div>
      )}

      {markIdPopup && (
        <div className="cc-modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && setMarkIdPopup(null)}>
          <div className="cc-modal" role="dialog" aria-label="Saved packing list">
            <div className="cc-modal-head">
              <div className="cc-panel-title">Saved packing list — Bundle {markIdPopup.bundleNumber}</div>
              <Button variant="ghost" onClick={() => setMarkIdPopup(null)} aria-label="Close">
                <X size={18} />
              </Button>
            </div>
            <div className="cc-modal-body">
              <div style={{ textAlign: "center", padding: "12px 12px 16px", borderRadius: 10, background: colors.successBg }}>
                <div className="cc-mini-label" style={{ marginBottom: 8 }}>Barcode — print this and stick it on the bundle</div>
                {popupDetails && (
                  <div className="cc-label-codes" style={{ marginBottom: 8 }}>
                    <DetailsBarcode details={popupDetails} />
                  </div>
                )}
                <div style={{ fontWeight: 700, letterSpacing: "0.04em", marginBottom: 2 }}>
                  {bundleBarcodeValue(booking?.code ?? "", markIdPopup.bundleNumber)}
                </div>
                <div className="cc-panel-desc">
                  {booking?.code} · Bundle {markIdPopup.bundleNumber}
                  {markIdPopup.bundleMarkId ? ` · Mark ID ${markIdPopup.bundleMarkId}` : ""}
                  {markIdPopup.items[0]?.netWeight ? ` · Net ${markIdPopup.items[0].netWeight} kg` : ""}
                  {markIdPopup.items[0]?.grossWeight ? ` · Gross ${markIdPopup.items[0].grossWeight} kg` : ""}
                </div>
              </div>
              <div className="cc-mini-label">Items</div>
              <table className="cc-table" style={{ width: "100%" }}>
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Fabric</th>
                    <th>Qty</th>
                    <th>Unit</th>
                    <th>Description</th>
                  </tr>
                </thead>
                <tbody>
                  {markIdPopup.items
                    .filter((i) => i.product || i.qty || i.unit || i.fabric || i.description)
                    .map((i, index) => (
                      <tr key={index}>
                        <td>{i.product || "—"}</td>
                        <td>{i.fabric || "—"}</td>
                        <td>{i.qty || 1}</td>
                        <td>{i.unit || "—"}</td>
                        <td>{i.description || "—"}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
              {savedBundleMarks.length > 1 && (
                <>
                  <div className="cc-mini-label">All bundles saved for {booking?.code} — click one for its details</div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    {savedBundleMarks.map((b) => (
                      <button
                        key={b.bundleNumber}
                        type="button"
                        className="cc-badge"
                        style={{ background: colors.successBg, color: colors.success, border: "none", cursor: "pointer" }}
                        onClick={() => {
                          setMarkIdPopup(null);
                          openBundle(bundleBarcodeValue(booking?.code ?? "", b.bundleNumber));
                        }}
                      >
                        Bundle {b.bundleNumber} → {bundleBarcodeValue(booking?.code ?? "", b.bundleNumber)}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
            <div className="cc-modal-foot">
              {booking && (
                <Button
                  onClick={() =>
                    printBarcodeLabel(
                      bundleBarcodeValue(booking.code, markIdPopup.bundleNumber),
                      bundleLabelLines(booking, markIdPopup.bundleNumber, markIdPopup.items[0] ?? {}),
                      popupDetails ?? undefined
                    )
                  }
                >
                  <Printer size={15} /> Print label
                </Button>
              )}
              <Button variant="primary" onClick={() => setMarkIdPopup(null)}>
                Done
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
