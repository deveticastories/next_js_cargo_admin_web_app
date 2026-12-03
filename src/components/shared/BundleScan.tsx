"use client";

/**
 * Bundle barcode lookup, available on every admin screen (mounted by `AppShell`):
 *
 *   - a handheld scanner read anywhere in the admin panel (outside a text field)
 *     opens that bundle's details — scanners "type" the barcode fast and end
 *     with Enter, which is how a scan is told apart from normal typing;
 *   - the top bar's "Scan bundle" button opens a box to scan or type one into;
 *   - clicking any `BundleBarcode` in a table opens it too (`useBundleScan`).
 *
 * The details come from the booking (sender, receiver, booking date) plus its
 * Package (that bundle's weights and items, and its global bundle mark ID).
 */

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Printer, ScanBarcode, X } from "lucide-react";
import type { Booking, BundleLineItem, Receiver, Sender } from "@/types";
import { useCargoData } from "@/components/providers/CargoDataProvider";
import { computeBundleMarkIds, flattenPackage, getAllPackages, packageBookingId } from "@/services/PackageServices";
import { bundleBarcodeValue, parseBundleBarcode, type BundleDetails, type BundleParty } from "@/utils/bundleBarcode";
import { fmtDate } from "@/utils/format";
import { Barcode, DetailsBarcode, printBarcodeLabel } from "@/components/ui/Barcode";
import { Button } from "@/components/ui/Button";
import { SkeletonTable } from "@/components/ui/Skeleton";

interface BundleScanContextValue {
  /** Show the details of the bundle a barcode value points at. */
  openBundle: (barcode: string) => void;
  /** Open the "Scan bundle" box (scan or type a barcode). */
  openScanner: () => void;
}

const BundleScanContext = createContext<BundleScanContextValue>({ openBundle: () => {}, openScanner: () => {} });

export const useBundleScan = () => useContext(BundleScanContext);

// A scanner sends each character within a few ms of the last; people type far slower.
const SCAN_KEY_GAP_MS = 50;
const MIN_SCAN_LENGTH = 4;

const isEditable = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));

export function BundleScanProvider({ children }: { children: ReactNode }) {
  const [barcode, setBarcode] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);

  // Hardware scanner, anywhere on the page outside a text field.
  useEffect(() => {
    let buffer = "";
    let last = 0;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditable(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      const now = Date.now();
      if (now - last > SCAN_KEY_GAP_MS) buffer = "";
      last = now;
      if (e.key === "Enter") {
        if (buffer.length >= MIN_SCAN_LENGTH && parseBundleBarcode(buffer)) {
          e.preventDefault();
          setScannerOpen(false);
          setBarcode(buffer);
        }
        buffer = "";
      } else if (e.key.length === 1) {
        buffer += e.key;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const value: BundleScanContextValue = {
    openBundle: (code) => {
      setScannerOpen(false);
      setBarcode(code);
    },
    openScanner: () => setScannerOpen(true),
  };

  return (
    <BundleScanContext.Provider value={value}>
      {children}
      {scannerOpen && (
        <ScanInputModal
          onClose={() => setScannerOpen(false)}
          onSubmit={(code) => {
            setScannerOpen(false);
            setBarcode(code);
          }}
        />
      )}
      {barcode && <BundleDetailsModal key={barcode} barcode={barcode} onClose={() => setBarcode(null)} onScanAnother={() => {
        setBarcode(null);
        setScannerOpen(true);
      }} />}
    </BundleScanContext.Provider>
  );
}

/** The top bar's "Scan bundle" box — a focused input a scanner types into (or a person types the barcode). */
function ScanInputModal({ onClose, onSubmit }: { onClose: () => void; onSubmit: (code: string) => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus(), []);

  const submit = () => {
    if (!parseBundleBarcode(text)) {
      setError("That isn't a bundle barcode — expected something like BKG-0007_01.");
      return;
    }
    onSubmit(text.trim().toUpperCase());
  };

  return (
    <div className="cc-modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="cc-modal" role="dialog" aria-label="Scan bundle">
        <div className="cc-modal-head">
          <div className="cc-panel-title">Scan bundle</div>
          <Button variant="ghost" onClick={onClose} aria-label="Close">
            <X size={18} />
          </Button>
        </div>
        <div className="cc-modal-body">
          <div className="cc-field">
            <label>Bundle barcode</label>
            <input
              ref={inputRef}
              value={text}
              placeholder="Scan the barcode, or type e.g. BKG-0007_01"
              onChange={(e) => {
                setText(e.target.value);
                setError("");
              }}
              onKeyDown={(e) => e.key === "Enter" && submit()}
            />
          </div>
          {error && <div className="cc-alert-error">{error}</div>}
        </div>
        <div className="cc-modal-foot">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={!text.trim()}>
            <ScanBarcode size={15} /> Show bundle
          </Button>
        </div>
      </div>
    </div>
  );
}

interface ScannedBundle {
  bundleMarkId?: number;
  netWeight: string;
  grossWeight: string;
  items: BundleLineItem[];
}

/** Everything about one scanned bundle: the booking, both parties, weights and items. */
function BundleDetailsModal({ barcode, onClose, onScanAnother }: { barcode: string; onClose: () => void; onScanAnother: () => void }) {
  const { bookings, senders, receivers, products, units, fabrics } = useCargoData();
  const parsed = parseBundleBarcode(barcode);
  const booking: Booking | undefined = parsed ? bookings.items.find((b) => b.code.toUpperCase() === parsed.bookingCode) : undefined;
  const [bundle, setBundle] = useState<ScannedBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const bookingId = booking?.id;
  useEffect(() => {
    if (!bookingId || !parsed) return;
    let cancelled = false;
    getAllPackages()
      .then((packages) => {
        if (cancelled) return;
        const pkg = packages.find((p) => packageBookingId(p) === bookingId);
        const doc = pkg?.bundles.find((b) => b.bundleNo === parsed.bundleNumber);
        if (!pkg || !doc) {
          setBundle(null);
          return;
        }
        const markIds = computeBundleMarkIds(packages);
        const rows = flattenPackage({ ...pkg, bundles: [doc] }, { products: products.items, units: units.items, fabrics: fabrics.items }, markIds);
        setBundle({
          bundleMarkId: doc._id ? markIds.get(doc._id) : undefined,
          netWeight: String(doc.netWeight ?? ""),
          grossWeight: String(doc.grossWeight ?? ""),
          items: rows,
        });
      })
      .catch(() => !cancelled && setError("Couldn't load this bundle's packing list."))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
    // `parsed` is re-derived from `barcode` every render — the bundle number is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookingId, parsed?.bundleNumber, products.items, units.items, fabrics.items]);

  const details = booking && parsed && bundle ? buildBundleDetails(booking, parsed.bundleNumber, bundle, senders.items, receivers.items) : null;
  const value = parsed && booking ? bundleBarcodeValue(booking.code, parsed.bundleNumber) : barcode;

  let body: ReactNode;
  if (!parsed) {
    body = <div className="cc-alert-error">&quot;{barcode}&quot; isn&apos;t a bundle barcode.</div>;
  } else if (!booking) {
    body = bookings.loading ? (
      <SkeletonTable columns={4} rows={3} />
    ) : (
      <div className="cc-alert-error">No booking found with ID {parsed.bookingCode}.</div>
    );
  } else if (loading) {
    body = <SkeletonTable columns={4} rows={3} />;
  } else if (error) {
    body = <div className="cc-alert-error">{error}</div>;
  } else if (!bundle) {
    body = <div className="cc-alert-error">Bundle {parsed.bundleNumber} of {booking.code} has no saved packing list yet.</div>;
  } else if (details) {
    body = (
      <>
        <div className="cc-label-codes">
          <DetailsBarcode details={details} />
        </div>
        <div className="cc-scan-facts">
          <Fact label="Booking ID" value={booking.code} />
          <Fact label="Bundle" value={String(parsed.bundleNumber)} />
          <Fact label="Bundle mark ID" value={bundle.bundleMarkId ? String(bundle.bundleMarkId) : "—"} />
          <Fact label="Booking date" value={details.bookingDate || "—"} />
          <Fact label="Booked on" value={details.bookedOn || details.bookingDate || "—"} />
          <Fact label="Net wt (kg)" value={bundle.netWeight || "—"} />
          <Fact label="Gross wt (kg)" value={bundle.grossWeight || "—"} />
        </div>
        <div className="cc-grid-2">
          <PartyBlock title="Sender details" party={details.sender} />
          <PartyBlock title="Receiver details" party={details.receiver} />
        </div>
        <div>
          <div className="cc-mini-label">Items</div>
          <div className="cc-table-wrap">
            <table className="cc-table">
              <thead>
                <tr>
                  <th>Product name</th>
                  <th>Qty</th>
                  <th>Unit</th>
                  <th>Fabric</th>
                  <th>Description</th>
                </tr>
              </thead>
              <tbody>
                {bundle.items.map((i, index) => (
                  <tr key={index}>
                    <td>{i.product || "—"}</td>
                    <td>{i.qty || "—"}</td>
                    <td>{i.unit || "—"}</td>
                    <td>{i.fabric || "—"}</td>
                    <td>{i.description || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </>
    );
  }

  return (
    <div className="cc-modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="cc-modal cc-modal-wide" role="dialog" aria-label="Bundle details">
        <div className="cc-modal-head">
          <div className="cc-panel-title">Bundle {value}</div>
          <Button variant="ghost" onClick={onClose} aria-label="Close">
            <X size={18} />
          </Button>
        </div>
        <div className="cc-modal-body">{body}</div>
        <div className="cc-modal-foot">
          {booking && bundle && details && (
            <Button onClick={() => printBarcodeLabel(value, bundleLabelLines(booking, parsed!.bundleNumber, bundle), details)}>
              <Printer size={15} /> Print label
            </Button>
          )}
          <Button onClick={onScanAnother}>
            <ScanBarcode size={15} /> Scan another
          </Button>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * A bundle's full details (booking, both parties, weights, items) — what the scan popup shows
 * and what its QR code carries. Each party's place comes from the booking first, else the
 * Senders / Receivers master.
 */
export function buildBundleDetails(
  booking: Booking,
  bundleNumber: number,
  bundle: { bundleMarkId?: number; netWeight?: string; grossWeight?: string; items: BundleLineItem[] },
  senders: Sender[],
  receivers: Receiver[]
): BundleDetails {
  const sender = senders.find((s) => s.name === booking.sender);
  const receiver = receivers.find((r) => r.name === booking.receiver);
  return {
    bookingCode: booking.code,
    bundleNumber,
    bundleMarkId: bundle.bundleMarkId,
    bookingDate: fmtDate(booking.date),
    bookedOn: booking.createdAt
      ? new Date(booking.createdAt).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
      : undefined,
    sender: {
      name: booking.sender,
      place: [booking.senderLocation || sender?.location, booking.senderCountry].filter(Boolean).join(", "),
      phone: sender?.whatsapp ?? "",
    },
    receiver: {
      name: booking.receiver,
      place: [booking.receiverLocation || receiver?.location, booking.receiverCountry || receiver?.country].filter(Boolean).join(", "),
      phone: receiver?.whatsapp ?? "",
      altPhone: receiver?.alternativeNo || undefined,
    },
    netWeight: bundle.netWeight ?? "",
    grossWeight: bundle.grossWeight ?? "",
    items: bundle.items,
  };
}

/** Text printed under a bundle label's barcode. */
export function bundleLabelLines(booking: Booking, bundleNumber: number, bundle: { netWeight?: string; grossWeight?: string }): string[] {
  return [
    `${booking.code} · Bundle ${bundleNumber}`,
    `${booking.sender} → ${booking.receiver}`,
    [bundle.netWeight ? `Net ${bundle.netWeight} kg` : "", bundle.grossWeight ? `Gross ${bundle.grossWeight} kg` : ""].filter(Boolean).join(" · "),
  ];
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="cc-scan-fact">
      <span>{label}</span>
      <b>{value}</b>
    </div>
  );
}

function PartyBlock({ title, party }: { title: string; party: BundleParty }) {
  const lines = [party.place, party.phone ? `Ph: ${party.phone}` : "", party.altPhone ? `Alt: ${party.altPhone}` : ""].filter(Boolean);
  return (
    <div className="cc-scan-party">
      <span>{title}</span>
      <b>{party.name || "—"}</b>
      {lines.map((line) => (
        <div key={line}>{line}</div>
      ))}
    </div>
  );
}

/** A bundle's barcode in a table cell — click it to see that bundle's details. */
export function BundleBarcode({ bookingCode, bundleNumber }: { bookingCode: string; bundleNumber: number }) {
  const { openBundle } = useBundleScan();
  const value = bundleBarcodeValue(bookingCode, bundleNumber);
  return (
    <button type="button" className="cc-barcode-cell" onClick={() => openBundle(value)} title={`Show details of ${value}`}>
      <Barcode value={value} height={30} barWidth={1} fontSize={11} />
    </button>
  );
}

/** Every bundle of a booking as barcodes — for per-booking table columns. */
export function BundleBarcodeList({ bookingCode, bundleNumbers }: { bookingCode: string; bundleNumbers: number[] }) {
  if (!bundleNumbers.length) return <>—</>;
  return (
    <div className="cc-barcode-list">
      {bundleNumbers.map((n) => (
        <BundleBarcode key={n} bookingCode={bookingCode} bundleNumber={n} />
      ))}
    </div>
  );
}
