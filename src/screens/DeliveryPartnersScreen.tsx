"use client";

import { useCargoData } from "@/components/providers/CargoDataProvider";
import { MasterView } from "@/components/shared/MasterView";
import { canonicalPlace } from "@/services/PricingServices";
import { money } from "@/utils/format";
import { sanitizeAmount, sanitizePhone, validateAmount, validatePhone } from "@/utils/validation";

/** Highest delivery charge (AED) a partner can be given — anything above is treated as a typo. */
const MAX_DELIVERY_CHARGE = 10000;

/** Last-mile delivery vendors at the receiving end. */
export function DeliveryPartnersScreen() {
  const { deliveryPartners, countries } = useCargoData();

  // Only the seeded countries can be picked — no "add new country" from here.
  const countryOptions = countries.items.map((c) => c.name);
  // New partners start "From" Dubai — the Country master's own spelling of it when it has one
  // (e.g. "UAE" / "United Arab Emirates", which count as Dubai elsewhere too).
  const defaultFrom =
    countryOptions.find((n) => n.trim().toLowerCase() === "dubai") ??
    countryOptions.find((n) => canonicalPlace(n) === "UAE") ??
    "";
  // From and To must differ — compared via `canonicalPlace`, so "Dubai" and "UAE" count as the same.
  const samePlace = (a: unknown, b: unknown) =>
    !!String(a ?? "").trim() && canonicalPlace(a).toLowerCase() === canonicalPlace(b).toLowerCase();
  const otherThan = (picked: unknown) => countryOptions.filter((n) => !samePlace(n, picked));

  return (
    <MasterView
      title="Delivery partners"
      desc="Last-mile delivery vendors"
      fields={(form) => [
        { key: "name", label: "Name", required: true },
        {
          key: "whatsapp",
          label: "WhatsApp number",
          required: true,
          unique: true,
          placeholder: "",
          validate: validatePhone,
          sanitize: sanitizePhone,
        },
        {
          key: "from",
          label: "From country",
          type: "search-select",
          options: otherThan(form.toCountry),
          placeholder: "Search country",
        },
        {
          key: "toCountry",
          label: "To country",
          type: "search-select",
          options: otherThan(form.from),
          placeholder: "Search country",
          validate: (v) => (samePlace(v, form.from) ? "From country and To country can't be the same." : null),
        },
        {
          key: "charge",
          label: "Delivery charge",
          type: "number",
          placeholder: `Up to ${MAX_DELIVERY_CHARGE.toLocaleString("en-US")}`,
          validate: validateAmount(MAX_DELIVERY_CHARGE),
          sanitize: sanitizeAmount(MAX_DELIVERY_CHARGE),
        },
      ]}
      columns={[
        { key: "name", label: "Name" },
        { key: "whatsapp", label: "WhatsApp" },
        { key: "from", label: "From" },
        { key: "toCountry", label: "To country" },
        { key: "charge", label: "Charge", render: (r) => money(r.charge) },
      ]}
      collection={deliveryPartners}
      initialNewValues={{ from: defaultFrom }}
    />
  );
}
