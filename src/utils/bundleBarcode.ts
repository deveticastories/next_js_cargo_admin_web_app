/**
 * A bundle's barcode value — `<Booking ID>_<bundle number, at least 2 digits>`, e.g.
 * "BKG-0007_01", "BKG-0007_12", "BKG-0007_101". Encoded as CODE128 (see `Barcode`), so a
 * handheld scanner types it back exactly; `parseBundleBarcode` turns that text into the
 * booking + bundle it points at.
 */
export function bundleBarcodeValue(bookingCode: string, bundleNumber: number): string {
  return `${bookingCode}_${String(bundleNumber).padStart(2, "0")}`;
}

/**
 * The booking code + bundle number in a scanned/typed barcode, or null if it isn't one.
 * Accepts the bare ID ("BKG-0007_01") or the label barcode's first line ("BARCODE: BKG-0007_01").
 */
export function parseBundleBarcode(raw: string): { bookingCode: string; bundleNumber: number } | null {
  const match = raw
    .trim()
    .toUpperCase()
    .replace(/^BARCODE:\s*/, "")
    .match(/^([^\s:]+)_(\d{1,4})$/);
  if (!match) return null;
  const bundleNumber = Number(match[2]);
  return bundleNumber > 0 ? { bookingCode: match[1], bundleNumber } : null;
}

/** Sender or receiver of a bundle's booking. */
export interface BundleParty {
  name: string;
  /** "Location, Country". */
  place: string;
  phone: string;
  altPhone?: string;
}

/** Everything about one bundle — what the scan popup shows and the label barcode carries (see `buildBundleDetails`). */
export interface BundleDetails {
  bookingCode: string;
  bundleNumber: number;
  bundleMarkId?: number;
  /** The booking's date. */
  bookingDate: string;
  /** When the booking was entered (date + time), if known. */
  bookedOn?: string;
  sender: BundleParty;
  receiver: BundleParty;
  netWeight: string;
  grossWeight: string;
  items: { product: string; qty: string; unit: string; fabric: string; description: string }[];
}

const isFilled = (i: BundleDetails["items"][number]) => Boolean(i.product || i.qty || i.unit || i.fabric || i.description);

/**
 * The bundle's details as plain text, one "LABEL: value" per line — what the label's PDF417
 * barcode holds, so any barcode scanner shows it. The first line is the bundle ID, which is
 * all the in-app scanner needs (see `parseBundleBarcode`). `maxItems` trims a very long item
 * list to fit the barcode, noting how many were left out.
 */
export function bundleDetailsText(d: BundleDetails, maxItems = Infinity): string {
  const party = (title: string, p: BundleParty) => [
    `${title}:`,
    `  NAME: ${p.name || "-"}`,
    `  PLACE: ${p.place || "-"}`,
    `  PHONE: ${p.phone || "-"}`,
    ...(p.altPhone ? [`  ALT PHONE: ${p.altPhone}`] : []),
  ];
  const items = d.items.filter(isFilled);
  const shown = items.slice(0, maxItems);
  return [
    `BARCODE: ${bundleBarcodeValue(d.bookingCode, d.bundleNumber)}`,
    `BOOKING ID: ${d.bookingCode}`,
    `BUNDLE: ${d.bundleNumber}`,
    `BUNDLE MARK ID: ${d.bundleMarkId ?? "-"}`,
    `BOOKING DATE: ${d.bookingDate || "-"}`,
    `BOOKED ON: ${d.bookedOn || d.bookingDate || "-"}`,
    ...party("SENDER DETAILS", d.sender),
    ...party("RECEIVER DETAILS", d.receiver),
    `NET WT (KG): ${d.netWeight || "-"}`,
    `GROSS WT (KG): ${d.grossWeight || "-"}`,
    // Column names once, then one compact row per item — keeps the barcode small enough to scan.
    `ITEMS (${items.length}) - PRODUCT NAME | QTY | UNIT | FABRIC | DESCRIPTION:`,
    ...shown.map((i, n) => `${n + 1}. ${[i.product, i.qty, i.unit, i.fabric, i.description].map((v) => v || "-").join(" | ")}`),
    ...(items.length > shown.length ? [`+${items.length - shown.length} MORE ITEMS - scan in Cargo Admin for the full list`] : []),
  ].join("\n");
}
