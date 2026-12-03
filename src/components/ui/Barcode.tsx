"use client";

import { useEffect, useMemo, useRef } from "react";
import JsBarcode from "jsbarcode";
import { toSVG } from "bwip-js/browser";
import { bundleDetailsText, type BundleDetails } from "@/utils/bundleBarcode";

export interface BarcodeProps {
  value: string;
  /** Bar height in px (excluding the text under it). */
  height?: number;
  /** Width of the thinnest bar in px. */
  barWidth?: number;
  fontSize?: number;
  /** Print the value as text under the bars. */
  displayValue?: boolean;
}

const barcodeOptions = ({ height = 60, barWidth = 2, fontSize = 14, displayValue = true }: Omit<BarcodeProps, "value">) => ({
  format: "CODE128",
  height,
  width: barWidth,
  fontSize,
  displayValue,
  margin: 8,
  // Always black on white — scanners need the contrast, whatever the app's theme.
  background: "#ffffff",
  lineColor: "#000000",
});

/** CODE128 barcode drawn as an inline SVG. */
export function Barcode({ value, ...options }: BarcodeProps) {
  const ref = useRef<SVGSVGElement>(null);
  const { height, barWidth, fontSize, displayValue } = options;

  useEffect(() => {
    if (!ref.current || !value) return;
    try {
      JsBarcode(ref.current, value, barcodeOptions({ height, barWidth, fontSize, displayValue }));
    } catch {
      // CODE128 covers every printable ASCII character, so this only trips on odd input — leave it blank.
    }
  }, [value, height, barWidth, fontSize, displayValue]);

  return <svg ref={ref} role="img" aria-label={`Barcode ${value}`} style={{ display: "block", maxWidth: "100%", height: "auto" }} />;
}

/**
 * A bundle's full details as a PDF417 barcode (SVG markup). CODE128 only fits the short
 * bundle ID; PDF417 — the stacked barcode on boarding passes — holds the whole details text,
 * so any barcode scanner shows booking, parties, weights and items. A very long item list is
 * trimmed until it fits. Returns "" if even the header won't fit.
 */
export function detailsBarcodeSvg(details: BundleDetails): string {
  for (let keep = details.items.length; keep >= 0; keep--) {
    // PDF417 text is single-byte — swap anything outside Latin-1 (rare in names) for "?".
    const text = bundleDetailsText(details, keep).normalize("NFKC").replace(/[^\x00-\xFF]/g, "?");
    // Wider for longer text, so the barcode doesn't become a tall, hard-to-scan strip.
    const columns = Math.min(15, Math.max(6, Math.ceil(text.length / 90)));
    try {
      // `columns` / `eclevel` are PDF417 options bwip-js accepts but doesn't type.
      const options = { bcid: "pdf417", text, columns, eclevel: 2, scale: 2, paddingwidth: 6, paddingheight: 6, backgroundcolor: "FFFFFF" };
      return toSVG(options as Parameters<typeof toSVG>[0]);
    } catch {
      // Too long for the symbol — try again with one item fewer.
    }
  }
  return "";
}

/** The bundle label's PDF417 barcode, holding every detail of the bundle. */
export function DetailsBarcode({ details, width = 340 }: { details: BundleDetails; width?: number }) {
  const key = JSON.stringify(details);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` captures every field of `details`
  const svg = useMemo(() => detailsBarcodeSvg(details), [key]);
  return (
    <div
      className="cc-details-barcode"
      style={{ width, maxWidth: "100%" }}
      role="img"
      aria-label={`Barcode with the details of ${details.bookingCode} bundle ${details.bundleNumber}`}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

/**
 * Opens a print dialog with a bundle label: the barcode plus a few lines of text under it.
 * Given `details`, the barcode is the PDF417 one holding everything; otherwise the CODE128 ID.
 */
export function printBarcodeLabel(value: string, lines: string[], details?: BundleDetails) {
  const win = window.open("", "_blank", "width=560,height=520");
  if (!win) return;
  let barcode = details ? detailsBarcodeSvg(details) : "";
  if (!barcode) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    JsBarcode(svg, value, barcodeOptions({ height: 80, barWidth: 2, fontSize: 16 }));
    barcode = svg.outerHTML;
  }
  const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  win.document.write(`<!doctype html><html><head><title>${escape(value)}</title>
<style>body{font-family:system-ui,sans-serif;text-align:center;margin:16px}p{margin:4px 0;font-size:14px}.code svg{width:420px;max-width:100%;height:auto}</style>
</head><body><div class="code">${barcode}</div><p><b>${escape(value)}</b></p>${lines.filter(Boolean).map((l) => `<p>${escape(l)}</p>`).join("")}</body></html>`);
  win.document.close();
  win.focus();
  win.print();
}
