"use client";

import { useEffect, useState } from "react";
import { useCargoData } from "@/components/providers/CargoDataProvider";
import { MasterView } from "@/components/shared/MasterView";
import { getBookingsOutsideUAE, type OutsideUaeBooking } from "@/services/DeliveryAssignServices";
import { fmtDate } from "@/utils/format";
import { sanitizeLrNo, validateLrNo } from "@/utils/validation";
import type { DeliveryAssign } from "@/types";

const bookingOptionLabel = (b: OutsideUaeBooking) =>
  `${b.code} — ${b.sender || "—"} → ${b.receiver || "—"}${
    b.receiverLocation || b.receiverCountry ? ` (${[b.receiverLocation, b.receiverCountry].filter(Boolean).join(", ")})` : ""
  }`;

/** Assign a delivery partner, LR number and expected date to a stuffed booking going outside the UAE. */
export function DeliveryAssignScreen() {
  const { deliveryAssigns, deliveryPartners, bookings } = useCargoData();
  // The Booking dropdown's source — stuffed bookings whose receiver is outside the UAE.
  const [outsideBookings, setOutsideBookings] = useState<OutsideUaeBooking[]>([]);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    let cancelled = false;
    getBookingsOutsideUAE()
      .then((list) => !cancelled && setOutsideBookings(list))
      .catch(() => !cancelled && setLoadError("Couldn't load the bookings going outside the UAE — the Booking list may be empty."));
    return () => {
      cancelled = true;
    };
    // Refetched whenever the assigns change, so a booking stuffed meanwhile shows up too.
  }, [deliveryAssigns.items]);

  // Each booking gets one delivery assign — already-assigned ones aren't offered again (except the one being edited).
  const assignedCodes = new Set(deliveryAssigns.items.map((a) => a.booking));
  const activePartners = deliveryPartners.items.filter((p) => p.status !== "Inactive");

  const bookingOf = (row: DeliveryAssign) =>
    bookings.items.find((b) => b.id === row.bookingRef) ?? outsideBookings.find((b) => b.id === row.bookingRef);

  return (
    <>
      {loadError && <div className="cc-alert-error" style={{ marginBottom: 12 }}>{loadError}</div>}
      <MasterView
        title="Delivery assign"
        desc="Assign a delivery partner to a stuffed booking going outside the UAE"
        fields={(form) => {
          const editingCode = form.id ? String(form.booking ?? "") : "";
          const bookingChoices = outsideBookings.filter((b) => b.code === editingCode || !assignedCodes.has(b.code));
          const options = bookingChoices.map((b) => b.code);
          // An edited assign's booking may have dropped off the outside-UAE list — keep it selectable.
          if (editingCode && !options.includes(editingCode)) options.unshift(editingCode);
          return [
            {
              key: "booking",
              label: "Booking",
              type: "search-select",
              placeholder: "Search booking",
              options,
              optionLabels: Object.fromEntries(bookingChoices.map((b) => [b.code, bookingOptionLabel(b)])),
              required: true,
            },
            {
              key: "deliveryPartner",
              label: "Delivery partner",
              type: "search-select",
              placeholder: "Search delivery partner",
              options: activePartners.map((p) => p.name),
              optionLabels: Object.fromEntries(
                activePartners.map((p) => [p.name, [p.name, [p.from, p.toCountry].filter(Boolean).join(" → ")].filter(Boolean).join(" — ")])
              ),
              required: true,
            },
            {
              key: "lrNumber",
              label: "LR number",
              required: true,
              unique: true,
              placeholder: "e.g. LR-2026/0012",
              validate: validateLrNo,
              sanitize: sanitizeLrNo,
            },
            { key: "expectedDeliveryDate", label: "Expected delivery date", type: "date", required: true },
            { key: "amount", label: "Amount", type: "number", required: true },
          ];
        }}
        columns={[
          { key: "booking", label: "Booking ID" },
          { key: "sender", label: "Sender", render: (r) => bookingOf(r)?.sender || "—" },
          {
            key: "receiver",
            label: "Receiver",
            render: (r) => {
              const b = bookingOf(r);
              const place = b ? [b.receiverLocation, b.receiverCountry].filter(Boolean).join(", ") : "";
              return (
                <div>
                  <div>{b?.receiver || "—"}</div>
                  {place && <div style={{ fontSize: 12, color: "var(--text-soft)" }}>{place}</div>}
                </div>
              );
            },
          },
          { key: "deliveryPartner", label: "Delivery partner", render: (r) => r.deliveryPartner || "—" },
          { key: "lrNumber", label: "LR number" },
          { key: "expectedDeliveryDate", label: "Expected delivery", render: (r) => (r.expectedDeliveryDate ? fmtDate(r.expectedDeliveryDate) : "—") },
          { key: "amount", label: "Amount", render: (r) => r.amount || 0 },
        ]}
        collection={deliveryAssigns}
        confirmStatusToggle
      />
    </>
  );
}
