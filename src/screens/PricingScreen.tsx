"use client";

import { useCargoData } from "@/components/providers/CargoDataProvider";
import { MasterView } from "@/components/shared/MasterView";
import { canonicalPlace } from "@/services/PricingServices";
import { money } from "@/utils/format";
import { sanitizeAmount, sanitizeName, validateAmount, validateLocation } from "@/utils/validation";

/** Highest price (AED) per unit a route can be given — anything above is treated as a typo. */
const MAX_PRICE = 99999;

/** Route-wise price per unit of measure. */
export function PricingScreen() {
  const { pricing } = useCargoData();
  // A route must go somewhere else — compared via `canonicalPlace`, so "dubai", "Dubai " and "UAE" all match.
  const samePlace = (a: unknown, b: unknown) =>
    !!String(a ?? "").trim() && canonicalPlace(a).toLowerCase() === canonicalPlace(b).toLowerCase();

  return (
    <MasterView
      title="Pricing"
      desc="Route-wise price per unit"
      hasStatus={false}
      fields={(form) => [
        { key: "from", label: "From", required: true, validate: validateLocation, sanitize: sanitizeName },
        {
          key: "to",
          label: "To",
          required: true,
          validate: (v) => validateLocation(v) ?? (samePlace(v, form.from) ? "From and To can't be the same place." : null),
          sanitize: sanitizeName,
        },
        {
          key: "uom",
          label: "Unit of measure",
          type: "select",
          options: ["Bundle", "Box", "CBM", "KG"],
          required: true,
          // One price per route + unit: another record (not the one being edited) with the same
          // places — case/spacing/alias-insensitive via `samePlace` — and unit is a duplicate.
          validate: (v) =>
            pricing.items.some(
              (r) => r.id !== form.id && samePlace(r.from, form.from) && samePlace(r.to, form.to) && r.uom === v,
            )
              ? `A ${v} price from ${form.from} to ${form.to} already exists — edit that one instead.`
              : null,
        },
        {
          key: "price",
          label: "Price",
          type: "number",
          required: true,
          placeholder: `Up to ${MAX_PRICE.toLocaleString("en-US")}`,
          validate: validateAmount(MAX_PRICE),
          sanitize: sanitizeAmount(MAX_PRICE),
        },
      ]}
      columns={[
        { key: "from", label: "From" },
        { key: "to", label: "To" },
        { key: "uom", label: "UOM" },
        { key: "price", label: "Price", render: (r) => money(r.price) },
      ]}
      collection={pricing}
    />
  );
}
