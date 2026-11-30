"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, Plus } from "lucide-react";
import { useCargoData } from "@/components/providers/CargoDataProvider";
import { StatCard } from "@/components/ui/StatCard";
import { SearchBar } from "@/components/ui/SearchBar";
import { Button } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { Field } from "@/components/ui/Field";
import { SearchableSelect } from "@/components/ui/SearchableSelect";
import { SkeletonTable } from "@/components/ui/Skeleton";
import { BookingRoute } from "@/components/ui/BookingRoute";
import { ApiError } from "@/utils/apiClient";
import { getAllPackages, packageBookingId } from "@/services/PackageServices";
import { fmtDate, money, todayISO, toDateInputValue } from "@/utils/format";
import { downloadTablePdf, pdfMoney } from "@/utils/pdf";
import type { Booking, PickupAssign } from "@/types";

const PICKUP_VIA_OPTIONS = ["Our Pickup Boy", "Direct to Store"] as const;

/** Create and track shipment bookings — the entry point of the whole cargo workflow. */
export function BookingScreen() {
  const { bookings, senders, receivers, pickupAssigns, pickupPartners } =
    useCargoData();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [modalRow, setModalRow] = useState<string | "new" | null>(null);
  const [form, setForm] = useState<Record<string, unknown>>({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // Bundle numbers whose packing list was saved (Package ready or Repacking), per booking id.
  const [listedByBooking, setListedByBooking] = useState<
    Map<string, Set<number>>
  >(new Map());
  const [loadingLists, setLoadingLists] = useState(true);
  // Bookings ticked for the PDF download.
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [downloading, setDownloading] = useState(false);
  // True while the modal was opened from the Collected pickups table — pick up via and
  // bundle count then come from that pickup run and can't be changed.
  const [fromPickup, setFromPickup] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getAllPackages()
      .then((packages) => {
        if (cancelled) return;
        const map = new Map<string, Set<number>>();
        for (const pkg of packages) {
          const bookingId = packageBookingId(pkg);
          if (!map.has(bookingId)) map.set(bookingId, new Set());
          for (const bundle of pkg.bundles)
            map.get(bookingId)!.add(bundle.bundleNo);
        }
        setListedByBooking(map);
      })
      .catch(() => {
        if (!cancelled) setListedByBooking(new Map());
      })
      .finally(() => {
        if (!cancelled) setLoadingLists(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // "Added" once every bundle of the booking has a saved packing list.
  const packageListAdded = (b: Booking) =>
    (listedByBooking.get(b.id)?.size ?? 0) >=
    Math.max(1, b.actualBundle || b.bundleCount || 1);

  const addCustomerFromSearch = (
    tab: "sender" | "receiver",
    typedName: string,
  ) => {
    const params = new URLSearchParams({
      tab,
      [tab === "sender" ? "newSender" : "newReceiver"]: "1",
    });
    if (typedName)
      params.set(tab === "sender" ? "senderName" : "receiverName", typedName);
    router.push(`/admin/customers?${params.toString()}`);
  };

  // "Pick up via" is our own pickup boy, the sender dropping off at the store, or one of
  // the active pickup partners. The form doesn't ask for a Pickup Assign — on save the booking
  // is linked to the most recent assign (that partner's most recent, when a partner is picked).
  // A partner with no assign yet is linked directly via `pickupPartner` instead.
  const partnerNames = pickupPartners.items
    .filter((p) => p.status !== "Inactive")
    .map((p) => p.name);
  const pickupViaOptions = [...new Set<string>([...partnerNames])];
  const latestPickupAssign = (partner: string | null) =>
    pickupAssigns.items
      .filter((p) => !partner || p.transport === partner)
      // Mongo ObjectIds start with their creation time, so the largest id is the newest record.
      .reduce<PickupAssign | undefined>(
        (latest, p) => (!latest || p.id > latest.id ? p : latest),
        undefined,
      );
  // Pickup runs marked Collected on the Pickup assign screen — listed above the bookings so
  // each collected run can be booked straight away, linked to its own LR No.
  const collectedPickups = pickupAssigns.items.filter(
    (p) => p.pickupStatus === "Collected",
  );
  const bookingCountByLr = new Map<string, number>();
  for (const b of bookings.items)
    bookingCountByLr.set(
      b.pickupOption,
      (bookingCountByLr.get(b.pickupOption) ?? 0) + 1,
    );
  const filtered = bookings.items.filter((b) =>
    Object.values(b).some((v) =>
      String(v).toLowerCase().includes(query.toLowerCase()),
    ),
  );
  // Header checkbox selects/clears every booking currently shown (respecting the search).
  const allSelected =
    filtered.length > 0 && filtered.every((b) => selectedIds.includes(b.id));
  const toggleAll = () =>
    setSelectedIds(
      allSelected
        ? selectedIds.filter((id) => !filtered.some((b) => b.id === id))
        : [...new Set([...selectedIds, ...filtered.map((b) => b.id)])],
    );
  const toggle = (id: string) =>
    setSelectedIds(
      selectedIds.includes(id)
        ? selectedIds.filter((x) => x !== id)
        : [...selectedIds, id],
    );
  // Ticked bookings — the PDF covers only these. Deleted ones simply drop out.
  const selectedBookings = bookings.items.filter((b) =>
    selectedIds.includes(b.id),
  );

  const packStatusLabel = (b: Booking) =>
    b.repackingStatus === "Ready to Ship" ||
    (!loadingLists && packageListAdded(b))
      ? "Package Ready"
      : b.repackingStatus === "Repacking Required"
        ? "Repacking"
        : b.repackingStatus || "-";

  const downloadPdf = async () => {
    if (!selectedBookings.length) return;
    setDownloading(true);
    try {
      const sum = (pick: (b: Booking) => number) =>
        selectedBookings.reduce(
          (total, b) => total + (Number(pick(b)) || 0),
          0,
        );
      await downloadTablePdf(`bookings-${todayISO()}.pdf`, {
        title: "BOOKING LIST",
        landscape: true,
        info: [
          ["Generated On", fmtDate(todayISO())],
          ["No. of Bookings", String(selectedBookings.length)],
        ],
        head: [
          "Sl No",
          "Booking ID",
          "Date",
          "Sender",
          "Receiver",
          "Bill",
          "Bundle Count",
          "Bundle",
          "Bundle Type",
          "Product Type",
          "Bundle Handling",
          "Pack Status",
          "Status",
        ],
        body: selectedBookings.map((b, i) => [
          String(i + 1),
          b.code,
          fmtDate(b.date),
          b.sender,
          b.receiver,
          b.billOption || "-",
          String(b.bundleCount || 0),
          b.actualBundle ? String(b.actualBundle) : "-",
          b.bundleType || "-",
          b.productType || "-",
          b.bundleHandlingCharge ? pdfMoney(b.bundleHandlingCharge) : "-",
          packStatusLabel(b),
          b.stuffed ? "Stuffed" : "Pending",
        ]),
        foot: [
          "",
          "Total",
          "",
          "",
          "",
          "",
          String(sum((b) => b.bundleCount)),
          String(sum((b) => b.actualBundle)),
          "",
          "",
          pdfMoney(sum((b) => b.bundleHandlingCharge)),
          "",
          "",
        ],
      });
    } catch {
      alert("Failed to generate the PDF.");
    } finally {
      setDownloading(false);
    }
  };

  const readyBundles = bookings.items
    .filter((b) => b.repackingStatus === "Ready to Ship")
    .reduce((sum, b) => sum + Number(b.bundleCount || 0), 0);
  // Bundle count total per unit of measure, across every booking.
  const bundleTypeTotals: Record<string, number> = {
    Bundle: 0,
    Box: 0,
    CBM: 0,
    KG: 0,
  };
  for (const b of bookings.items) {
    if (b.bundleType && b.bundleType in bundleTypeTotals) {
      bundleTypeTotals[b.bundleType] += Number(b.bundleCount || 0);
    }
  }

  const openNew = () => {
    setForm({
      date: todayISO(),
      billOption: "With Bill",
      bundleType: "Bundle",
      productType: "Normal",
      repackingStatus: "Repacking Required",
      status: "Active",
      pickupVia: PICKUP_VIA_OPTIONS[0],
    });
    setModalRow("new");
    setFromPickup(false);
    setError("");
  };
  // New booking prefilled from a collected pickup run: linked to that run's LR No, picked up
  // via its transport, with the collected bundle count as the bundle count. Both are locked.
  const openNewFromPickup = (pickup: PickupAssign) => {
    openNew();
    setForm((f) => ({
      ...f,
      pickupVia: pickup.transport,
      pickupOption: pickup.lrNo,
      bundleCount: pickup.collectedBundle || pickup.bundleCount,
    }));
    setFromPickup(true);
  };
  const openEdit = (row: Booking) => {
    // Bookings saved with a partner remember it; the rest came via our pickup boy.
    setForm({
      ...row,
      date: toDateInputValue(row.date),
      pickupVia:
        row.pickupPartner ||
        (row.pickupVia === "Direct to Store"
          ? "Direct to Store"
          : PICKUP_VIA_OPTIONS[0]),
    });
    setModalRow(row.id);
    setFromPickup(false);
    setError("");
  };

  const save = async () => {
    // Name exactly which required fields are still empty, including a Branded booking's
    // brand handling charge (only shown — and so only required — for Branded products).
    const missing = [
      !form.sender && "Sender",
      !form.receiver && "Receiver",
      !form.pickupVia && "Pick up via",
      !form.bundleCount && "Bundle count",
      form.productType === "Branded" && !(Number(form.brandHandlingCharge) > 0) && "Brand handling charge",
    ].filter(Boolean) as string[];
    if (missing.length) {
      setError(
        missing.length === 1
          ? `${missing[0]} is required.`
          : `${missing.slice(0, -1).join(", ")} and ${missing.at(-1)} are required.`,
      );
      return;
    }
    const directToStore = form.pickupVia === "Direct to Store";
    // Any partner, not just active ones — an edited booking may still point at a since-deactivated one.
    const partner = pickupPartners.items.some((p) => p.name === form.pickupVia)
      ? (form.pickupVia as string)
      : null;
    // Direct to Store never links an assign. Otherwise editing keeps the booking's existing assign unless
    // "Pick up via" was changed (which clears it), and a new booking links the newest one if any exists —
    // with none, Our Pickup Boy saves unlinked and a partner saves against the partner alone.
    const pickupOption = directToStore
      ? ""
      : (form.pickupOption as string) ||
        latestPickupAssign(partner)?.lrNo ||
        "";
    const pickupVia: Booking["pickupVia"] = directToStore
      ? "Direct to Store"
      : partner
        ? "Pickup Partner"
        : "Our Pickup Boy";
    // Each extra charge only applies under its own condition — zero it out
    // here (regardless of what's still sitting in the hidden field) so a
    // charge typed in while its condition held can never be saved once the
    // booking no longer meets it (e.g. product type switched away from
    // "Branded" after a brand handling charge was entered).
    const payload = {
      ...form,
      pickupOption,
      pickupPartner: partner ?? "",
      pickupVia,
      brandHandlingCharge:
        form.productType === "Branded"
          ? Number(form.brandHandlingCharge) || 0
          : 0,
      pickupCharge:
        form.billOption === "Without Bill" ? Number(form.pickupCharge) || 0 : 0,
      bundleHandlingCharge:
        Number(form.bundleCount) < 5
          ? Number(form.bundleHandlingCharge) || 0
          : 0,
    };
    setSaving(true);
    try {
      if (modalRow === "new") await bookings.create(payload);
      else await bookings.update(modalRow as string, payload);
      setModalRow(null);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Something went wrong. Please try again.",
      );
    } finally {
      setSaving(false);
    }
  };

  const removeBooking = async (row: Booking) => {
    if (!window.confirm(`Delete booking ${row.code}?`)) return;
    setDeletingId(row.id);
    try {
      await bookings.remove(row.id);
    } catch (err) {
      alert(
        err instanceof ApiError ? err.message : "Failed to delete booking.",
      );
    } finally {
      setDeletingId(null);
    }
  };

  const set = (k: string, v: string) => setForm({ ...form, [k]: v });

  const showBrandHandlingCharge = form.productType === "Branded";
  const showPickupCharge = form.billOption === "Without Bill";
  const showBundleHandlingCharge =
    Number(form.bundleCount) > 0 && Number(form.bundleCount) < 5;

  return (
    <div>
      <div className="cc-stat-grid">
        <StatCard label="Total bookings" value={bookings.items.length} />
        <StatCard label="Ready-to-ship bundles" value={readyBundles} />
        <StatCard label="Box" value={bundleTypeTotals.Box} />
        <StatCard label="Bundles" value={bundleTypeTotals.Bundle} />
        <StatCard label="CBM" value={bundleTypeTotals.CBM} />
        <StatCard label="KG" value={bundleTypeTotals.KG} />
      </div>
      <div className="cc-card" style={{ marginBottom: 16 }}>
        <div className="cc-panel-head">
          <div>
            <div className="cc-panel-title">Collected pickups</div>
            <div className="cc-panel-desc">
              Pickup runs marked Collected on the Pickup assign screen — book
              them from here
            </div>
          </div>
        </div>
        {pickupAssigns.loading ? (
          <SkeletonTable columns={7} />
        ) : (
          <DataTable
            columns={[
              { key: "transport", label: "Transport" },
              { key: "lrNo", label: "LR No" },
              { key: "bundleCount", label: "Assigned bundles" },
              { key: "collectedBundle", label: "Collected bundle" },
              {
                key: "pickupStatus",
                label: "Pickup status",
                render: (r) => <Badge value={r.pickupStatus} />,
              },
              {
                key: "bookings",
                label: "Bookings",
                render: (r) => bookingCountByLr.get(r.lrNo) ?? 0,
              },
              {
                key: "book",
                label: "",
                render: (r) => (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => openNewFromPickup(r)}
                  >
                    <Plus size={13} /> Create booking
                  </Button>
                ),
              },
            ]}
            rows={collectedPickups}
            pageSize={5}
            emptyText="No collected pickups yet."
          />
        )}
      </div>
      <div className="cc-card">
        <div className="cc-panel-head">
          <div>
            <div className="cc-panel-title">Bookings</div>
            <div className="cc-panel-desc">
              Every shipment booked, with its current pack status
            </div>
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <SearchBar
              value={query}
              onChange={setQuery}
              placeholder="Search bookings"
            />
            <Button
              onClick={downloadPdf}
              loading={downloading}
              disabled={!selectedBookings.length}
              title={
                selectedBookings.length
                  ? undefined
                  : "Select at least one booking first"
              }
            >
              {!downloading && <Download size={15} />} Download PDF
              {selectedBookings.length ? ` (${selectedBookings.length})` : ""}
            </Button>
            <Button variant="primary" onClick={openNew}>
              <Plus size={15} /> New booking
            </Button>
          </div>
        </div>
        {bookings.loading ? (
          <SkeletonTable columns={13} />
        ) : (
          <DataTable
            columns={[
              {
                key: "select",
                label: (
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleAll}
                    aria-label="Select all bookings"
                  />
                ),
                render: (r) => (
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(r.id)}
                    onChange={() => toggle(r.id)}
                    aria-label={`Select ${r.code}`}
                  />
                ),
              },
              { key: "code", label: "Booking ID" },
              // Sender → receiver with the from/to places highlighted, like the mobile app's booking card.
              {
                key: "route",
                label: "Sender → Receiver",
                render: (r) => (
                  <BookingRoute
                    booking={r}
                    senders={senders.items}
                    receivers={receivers.items}
                  />
                ),
              },
              {
                key: "date",
                label: "Booked on",
                render: (r) => fmtDate(r.date),
              },
              { key: "bundleCount", label: "Actual bundle" },
              // Set by the Repacking screen's "Confirm" action, not the booking form — 0/"—" until repacking's been confirmed once.
              {
                key: "actualBundle",
                label: "Bundle",
                render: (r) => (r.actualBundle ? r.actualBundle : "—"),
              },
              {
                key: "bundleType",
                label: "Bundle type",
                render: (r) => r.bundleType || "—",
              },
              // Only charged when the booking has fewer than 5 bundles — "—" otherwise.
              {
                key: "bundleHandlingCharge",
                label: "Bundle handling charge (below 5 bundles)",
                render: (r) =>
                  r.bundleHandlingCharge ? money(r.bundleHandlingCharge) : "—",
              },
              { key: "productType", label: "Product type" },
              {
                key: "billOption",
                label: "Bill",
                render: (r) => <Badge value={r.billOption} />,
              },
              // A booking whose package list is Added reads as Package Ready, even if it was saved as Repacking Required.
              {
                key: "repackingStatus",
                label: "Pack status",
                render: (r) =>
                  r.repackingStatus === "Ready to Ship" ||
                  (!loadingLists && packageListAdded(r)) ? (
                    <Badge value="Ready to Ship" label="Package Ready" />
                  ) : (
                    <Badge value={r.repackingStatus} />
                  ),
              },
              {
                key: "packageListStatus",
                label: "Package list status",
                render: (r) =>
                  loadingLists ? (
                    "…"
                  ) : packageListAdded(r) ? (
                    <Badge value="Added" />
                  ) : (
                    "—"
                  ),
              },
              {
                key: "status",
                label: "Status",
                render: (r) => (
                  <Badge value={r.stuffed ? "Stuffed" : "Pending"} />
                ),
              },
            ]}
            rows={filtered}
            pageSize={15}
            onEdit={openEdit}
            onDelete={removeBooking}
            // Once a booking has been marked Ready to Ship or repacked, it's part of the downstream workflow.
            canDelete={(r) =>
              r.repackingStatus !== "Ready to Ship" && !r.actualBundle
            }
            // Edit follows the same rule as delete — hidden whenever the delete icon is.
            canEdit={(r) =>
              r.repackingStatus !== "Ready to Ship" && !r.actualBundle
            }
            busyRowId={deletingId}
          />
        )}
      </div>
      {modalRow && (
        <Modal
          title={modalRow === "new" ? "New booking" : "Edit booking"}
          onClose={() => setModalRow(null)}
          onSubmit={save}
          submitLabel="Save booking"
          submitting={saving}
        >
          <div className="cc-grid-2">
            <SearchableSelect
              label="Sender"
              value={(form.sender as string) ?? ""}
              options={senders.items.map((s) => s.name)}
              optionSublabels={Object.fromEntries(
                senders.items.map((s) => [s.name, s.location]),
              )}
              placeholder="Search sender"
              onChange={(v) => set("sender", v)}
              onCreateNew={(q) => addCustomerFromSearch("sender", q)}
            />
            <SearchableSelect
              label="Receiver"
              value={(form.receiver as string) ?? ""}
              options={receivers.items.map((r) => r.name)}
              optionSublabels={Object.fromEntries(
                receivers.items.map((r) => [
                  r.name,
                  [r.location, r.country].filter(Boolean).join(", "),
                ]),
              )}
              placeholder="Search receiver"
              createLabel="Add new receiver"
              onChange={(v) => set("receiver", v)}
              onCreateNew={(q) => addCustomerFromSearch("receiver", q)}
            />
          </div>
          <SearchableSelect
            label="Pick up via"
            value={(form.pickupVia as string) ?? ""}
            options={pickupViaOptions}
            placeholder="Search pickup partner"
            disabled={fromPickup}
            onChange={(v) =>
              setForm({
                ...form,
                pickupVia: v,
                ...(v !== form.pickupVia && { pickupOption: "" }),
              })
            }
          />
          {Boolean(form.pickupOption) && (
            <div
              className="cc-panel-desc"
              style={{ marginTop: -4, marginBottom: 8 }}
            >
              Linked pickup: LR {form.pickupOption as string}
            </div>
          )}
          <div className="cc-grid-2">
            <Field
              field={{ key: "date", label: "Booking date", type: "date" }}
              value={form.date}
              onChange={set}
            />
            <Field
              field={{
                key: "billOption",
                label: "Bill option",
                type: "select",
                options: ["With Bill", "Without Bill"],
              }}
              value={form.billOption}
              onChange={set}
            />
          </div>
          <div className="cc-grid-2">
            <Field
              field={{
                key: "bundleCount",
                label: "Bundle count",
                type: "number",
                disabled: fromPickup,
              }}
              value={form.bundleCount}
              onChange={set}
            />
            <Field
              field={{
                key: "bundleType",
                label: "Bundle type",
                type: "select",
                options: ["Bundle", "Box", "CBM", "KG"],
              }}
              value={form.bundleType}
              onChange={set}
            />
          </div>
          <div className="cc-grid-2">
            <Field
              field={{
                key: "productType",
                label: "Product type",
                type: "select",
                options: ["Branded", "Normal"],
              }}
              value={form.productType}
              onChange={set}
            />
            <Field
              field={{
                key: "repackingStatus",
                label: "Pack status",
                type: "select",
                options: ["Ready to Ship", "Repacking Required"],
                optionLabels: {
                  "Ready to Ship": "Package Ready",
                  "Repacking Required": "Repacking",
                },
              }}
              value={form.repackingStatus}
              onChange={set}
            />
          </div>
          {(showBrandHandlingCharge ||
            showPickupCharge ||
            showBundleHandlingCharge) && (
            <div className="cc-grid-2">
              {showBrandHandlingCharge && (
                <Field
                  field={{
                    key: "brandHandlingCharge",
                    label: "Brand handling charge",
                    type: "number",
                    required: true,
                  }}
                  value={form.brandHandlingCharge}
                  onChange={set}
                />
              )}
              {showPickupCharge && (
                <Field
                  field={{
                    key: "pickupCharge",
                    label: "Pickup charge",
                    type: "number",
                  }}
                  value={form.pickupCharge}
                  onChange={set}
                />
              )}
              {showBundleHandlingCharge && (
                <Field
                  field={{
                    key: "bundleHandlingCharge",
                    label: "Bundle handling charge (below 5 bundles)",
                    type: "number",
                  }}
                  value={form.bundleHandlingCharge}
                  onChange={set}
                />
              )}
            </div>
          )}
          <Field
            field={{
              key: "status",
              label: "Status",
              type: "select",
              options: ["Active", "Inactive"],
            }}
            value={form.status}
            onChange={set}
          />
          {error && <div className="cc-error">{error}</div>}
        </Modal>
      )}
    </div>
  );
}
