"use client";

import { useCargoData } from "@/components/providers/CargoDataProvider";
import { MasterView } from "@/components/shared/MasterView";
import {
  sanitizeName,
  sanitizePhone,
  validateLocation,
  validateName,
  validatePhone,
} from "@/utils/validation";

/** Kochi and UAE store (warehouse) locations. */
export function StoresScreen() {
  const { stores } = useCargoData();

  return (
    <MasterView
      title="Stores"
      desc="Warehouse locations"
      fields={[
        {
          key: "location",
          label: "Location",
          required: true,
          validate: validateLocation,
          sanitize: sanitizeName,
        },
        {
          key: "contact",
          label: "Contact number",
          required: true,
          placeholder: "",
          validate: validatePhone,
          sanitize: sanitizePhone,
        },
        { key: "inCharge", label: "Store in charge", required: true, validate: validateName, sanitize: sanitizeName },
      ]}
      columns={[
        { key: "code", label: "Store ID" },
        { key: "location", label: "Location" },
        { key: "contact", label: "Contact" },
        { key: "inCharge", label: "In charge" },
      ]}
      collection={stores}
    />
  );
}
