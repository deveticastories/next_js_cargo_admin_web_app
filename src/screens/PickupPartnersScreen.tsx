"use client";

import { useCargoData } from "@/components/providers/CargoDataProvider";
import { MasterView } from "@/components/shared/MasterView";
import { sanitizeName, sanitizePhone, validateName, validatePhone } from "@/utils/validation";

/** Third-party partners who collect bundles from senders. */
export function PickupPartnersScreen() {
  const { pickupPartners } = useCargoData();

  return (
    <MasterView
      title="Pickup partners"
      desc="Third-party collection partners"
      fields={[
        { key: "name", label: "Name", required: true, validate: validateName, sanitize: sanitizeName },
        {
          key: "whatsapp",
          label: "WhatsApp number",
          required: true,
          placeholder: "",
          validate: validatePhone,
          sanitize: sanitizePhone,
        },
      ]}
      columns={[
        { key: "name", label: "Name" },
        { key: "whatsapp", label: "WhatsApp" },
      ]}
      collection={pickupPartners}
    />
  );
}
