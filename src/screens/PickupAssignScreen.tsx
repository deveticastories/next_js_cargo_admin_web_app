"use client";

import { useState } from "react";
import { useCargoData } from "@/components/providers/CargoDataProvider";
import { MasterView } from "@/components/shared/MasterView";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { NoticeModal } from "@/components/ui/NoticeModal";
import { Field } from "@/components/ui/Field";
import { ApiError } from "@/utils/apiClient";
import { sanitizeLrNo, validateLrNo } from "@/utils/validation";
import type { PickupAssign } from "@/types";

// Booking's own "pickup via" choices, which also live in the Pickup partners master — they
// aren't transports you can assign a collection run to, so Choose transport hides them.
// Matched loosely (case, spacing, "pick boy" / "pickup boy") since they're typed in by hand.
const NON_TRANSPORT_PARTNER = /^(direct to store|our pick ?(up)? ?boy)$/;
/** The pickup status cargo-backend derives from a collected count. */
const pickupStatusFor = (collected: number, assigned: number) =>
  collected <= 0 ? "Pending" : collected >= assigned ? "Collected" : "Partially Collected";

const isAssignableTransport = (name: string) => !NON_TRANSPORT_PARTNER.test(name.trim().toLowerCase().replace(/\s+/g, " "));

/** Assign a transport (pickup partner) and LR number to a collection run. */
export function PickupAssignScreen() {
  const { pickupAssigns, pickupPartners, senders, receivers } = useCargoData();
  // Clicking a "Pending" row's Pickup status badge opens this popup to record how many
  // bundles were actually collected, then marks that row "Collected". Once collected,
  // the badge is locked — no popup, no further pickup-status changes from the table.
  // The same popup also opens from a Collected row's "Collected bundle" number, to correct that count —
  // unless every assigned bundle was collected (see `isFullyCollected`), which locks the count.
  const [collectRow, setCollectRow] = useState<PickupAssign | null>(null);
  const [collectedBundleInput, setCollectedBundleInput] = useState("");
  const [collecting, setCollecting] = useState(false);
  const [collectError, setCollectError] = useState("");
  // Payment status needs no extra data (unlike Pickup status' bundle count), so a badge
  // click just confirms (via the app-styled `ConfirmModal`, not a browser `window.confirm`)
  // and marks it Paid. Paid is final: clicking a Paid badge just shows an alert.
  const [paymentBusyId, setPaymentBusyId] = useState<string | null>(null);
  const [paymentConfirmRow, setPaymentConfirmRow] = useState<PickupAssign | null>(null);
  // Set when a Paid badge is clicked — Paid is final, so this just explains why nothing happens.
  const [paidLockedRow, setPaidLockedRow] = useState<PickupAssign | null>(null);

  // Some bundles recorded — cargo-backend saves "Partially Collected" when fewer than assigned
  // were collected, "Collected" when all were (same rule as the mobile app).
  const isStarted = (row: PickupAssign) => row.pickupStatus === "Collected" || row.pickupStatus === "Partially Collected";
  // All assigned bundles collected (e.g. Bundles 2, Collected 2) — the count is final.
  const isFullyCollected = (row: PickupAssign) =>
    isStarted(row) && Number(row.collectedBundle || 0) >= Number(row.bundleCount || 0);
  const balanceOf = (row: PickupAssign) =>
    Math.max(0, Number(row.bundleCount || 0) - (isStarted(row) ? Number(row.collectedBundle || 0) : 0));

  const openCollect = (row: PickupAssign) => {
    if (isFullyCollected(row)) return;
    setCollectRow(row);
    // Editing an already-collected row starts from its saved count.
    setCollectedBundleInput(isStarted(row) && row.collectedBundle ? String(row.collectedBundle) : "");
    setCollectError("");
  };

  const submitCollect = async () => {
    if (!collectRow) return;
    if (!collectedBundleInput || Number(collectedBundleInput) <= 0) {
      setCollectError("Enter how many bundles were collected.");
      return;
    }
    if (Number(collectedBundleInput) > Number(collectRow.bundleCount || 0)) {
      setCollectError(`Collected bundle can't be more than the ${collectRow.bundleCount} bundles assigned.`);
      return;
    }
    setCollecting(true);
    try {
      await pickupAssigns.update(collectRow.id, {
        pickupStatus: pickupStatusFor(Number(collectedBundleInput), Number(collectRow.bundleCount || 0)),
        collectedBundle: Number(collectedBundleInput),
      });
      setCollectRow(null);
    } catch (err) {
      setCollectError(err instanceof ApiError ? err.message : "Failed to save.");
    } finally {
      setCollecting(false);
    }
  };

  const confirmTogglePayment = async () => {
    if (!paymentConfirmRow) return;
    const row = paymentConfirmRow;
    setPaymentBusyId(row.id);
    try {
      await pickupAssigns.update(row.id, { paymentStatus: row.paymentStatus === "Paid" ? "Unpaid" : "Paid" });
      setPaymentConfirmRow(null);
    } catch (err) {
      alert(err instanceof ApiError ? err.message : "Failed to update payment status.");
    } finally {
      setPaymentBusyId(null);
    }
  };

  return (
    <>
      <MasterView
        title="Pickup assign"
        desc="Assign a transport to a collection run"
        fields={[
          {
            key: "transport",
            label: "Choose transport",
            type: "select",
            placeholder: "Select transport",
            options: pickupPartners.items.map((p) => p.name).filter(isAssignableTransport),
            required: true,
          },
          // Optional — only when the run is for a known sender / receiver.
          {
            key: "sender",
            label: "Sender",
            type: "search-select",
            options: senders.items.map((c) => c.name),
            placeholder: "Search sender (optional)",
          },
          {
            key: "receiver",
            label: "Receiver",
            type: "search-select",
            options: receivers.items.map((c) => c.name),
            placeholder: "Search receiver (optional)",
          },
          {
            key: "lrNo",
            label: "LR number",
            required: true,
            unique: true,
            placeholder: "e.g. LR-2026/0012",
            validate: validateLrNo,
            sanitize: sanitizeLrNo,
          },
          { key: "bundleCount", label: "Number of bundles", type: "number", required: true },
          { key: "amount", label: "Amount", type: "number", required: true },
          { key: "paymentStatus", label: "Payment status", type: "select", options: ["Unpaid", "Paid"], required: true },
          // Pickup status is deliberately not editable here — it starts at "Pending" (see
          // `initialNewValues` below) and only ever moves to "Collected" through the table's
          // own popup, which is the one place `collectedBundle` gets recorded alongside it.
        ]}
        columns={[
          { key: "transport", label: "Transport" },
          { key: "sender", label: "Sender", render: (r) => r.sender || "—" },
          { key: "receiver", label: "Receiver", render: (r) => r.receiver || "—" },
          { key: "lrNo", label: "LR No" },
          { key: "bundleCount", label: "Bundles" },
          { key: "amount", label: "Amount", render: (r) => r.amount || 0 },
          {
            key: "paymentStatus",
            label: "Payment",
            render: (r) => (
              <span
                onClick={() => {
                  if (paymentBusyId === r.id) return;
                  if (r.paymentStatus === "Paid") {
                    setPaidLockedRow(r);
                    return;
                  }
                  setPaymentConfirmRow(r);
                }}
                style={paymentBusyId === r.id ? { cursor: "default", opacity: 0.5, pointerEvents: "none" } : { cursor: "pointer" }}
                title={r.paymentStatus === "Paid" ? "Paid — can't be changed back to Unpaid" : "Click to mark as Paid"}
              >
                <Badge value={r.paymentStatus} />
              </span>
            ),
          },
          {
            key: "pickupStatus",
            label: "Pickup status",
            // From the counts, so an older record saved as "Collected" with bundles still due reads as partial.
            render: (r) =>
              isFullyCollected(r) ? (
                <Badge value="Collected" />
              ) : (
                <span onClick={() => openCollect(r)} style={{ cursor: "pointer" }} title="Click to record collected bundles">
                  <Badge value={isStarted(r) ? "Partially Collected" : "Pending"} />
                </span>
              ),
          },
          {
            key: "collectedBundle",
            label: "Collected bundle",
            render: (r) =>
              isFullyCollected(r) ? (
                <span title="All bundles collected — can't be changed">{r.collectedBundle || 0}</span>
              ) : isStarted(r) ? (
                <span
                  onClick={() => openCollect(r)}
                  style={{ cursor: "pointer", color: "var(--accent)", fontWeight: 600, textDecoration: "underline dotted" }}
                  title="Click to edit the collected bundle count"
                >
                  {r.collectedBundle || 0}
                </span>
              ) : (
                0
              ),
          },
          // Bundles assigned but not yet collected — all of them while the run is Pending.
          { key: "balanceBundle", label: "Balance bundle", render: (r) => balanceOf(r) },
        ]}
        collection={pickupAssigns}
        initialNewValues={{ paymentStatus: "Unpaid", pickupStatus: "Pending" }}
        canDelete={(r) => !isStarted(r)}
        // Once every bundle is collected the run is closed — no more edits from the form.
        canEdit={(r) => !isFullyCollected(r)}
        // Paid is final — the edit form can't flip it back to Unpaid either.
        isFieldDisabled={(key, saved) => key === "paymentStatus" && saved?.paymentStatus === "Paid"}
        confirmStatusToggle
      />

      {collectRow && (
        <Modal
          title={
            isStarted(collectRow)
              ? `Edit collected bundle — "${collectRow.transport}" (${collectRow.lrNo})`
              : `Mark "${collectRow.transport}" (${collectRow.lrNo}) as collected`
          }
          onClose={() => setCollectRow(null)}
          onSubmit={submitCollect}
          submitLabel="Submit"
          submitting={collecting}
        >
          <Field
            field={{ key: "collectedBundle", label: "Collected bundle", type: "number", required: true }}
            value={collectedBundleInput}
            onChange={(_, v) => setCollectedBundleInput(v)}
          />
          <div className="cc-panel-desc" style={{ marginTop: 8 }}>
            Assigned: {collectRow.bundleCount} · Balance:{" "}
            {Math.max(0, Number(collectRow.bundleCount || 0) - Number(collectedBundleInput || 0))}
          </div>
          {collectError && <div className="cc-error">{collectError}</div>}
        </Modal>
      )}

      {paidLockedRow && (
        <NoticeModal
          title="Payment already Paid"
          message={`"${paidLockedRow.transport}" (${paidLockedRow.lrNo}) is already marked as Paid. A paid payment status can't be changed back to Unpaid.`}
          onClose={() => setPaidLockedRow(null)}
        />
      )}

      {paymentConfirmRow && (
        <ConfirmModal
          title="Change payment status?"
          message={`Are you sure you want to change the payment status to ${
            paymentConfirmRow.paymentStatus === "Paid" ? "Unpaid" : "Paid"
          }?`}
          confirmLabel="Yes, change it"
          submitting={paymentBusyId === paymentConfirmRow.id}
          onConfirm={confirmTogglePayment}
          onCancel={() => setPaymentConfirmRow(null)}
        />
      )}
    </>
  );
}
