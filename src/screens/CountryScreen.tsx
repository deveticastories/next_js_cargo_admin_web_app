"use client";

import { useCargoData } from "@/components/providers/CargoDataProvider";
import { MasterView } from "@/components/shared/MasterView";

/**
 * Countries and their locations, as seeded by cargo-backend on startup. View
 * only — they're fixed master data that every country/location dropdown
 * (Receivers, Delivery partners) picks from, so nothing here adds, edits or
 * deletes them.
 */
export function CountryScreen() {
  const { countries } = useCargoData();

  return (
    <MasterView
      title="Country"
      desc="Predefined countries and their locations"
      fields={[]}
      columns={[
        { key: "name", label: "Name" },
        { key: "locations", label: "Locations", render: (r) => r.locations.join(", ") || "—" },
      ]}
      collection={countries}
      readOnly
    />
  );
}
