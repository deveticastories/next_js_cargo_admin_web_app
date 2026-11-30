"use client";

/**
 * Generic master/detail CRUD screen: search + table + add/edit modal,
 * backed by a live API collection (see `useApiCollection`). This single
 * component powers Team, Stores, Delivery partners, Pickup partners,
 * Pricing, Pickup assign, Daily expense, and both tabs of Customers — every
 * screen just supplies its `fields`/`columns` and an `ApiCollection`. Code
 * generation and duplicate-checking happen server-side, so this component
 * doesn't need to know about either.
 */

import { useMemo, useState, type ReactNode } from "react";
import type { ColumnConfig, FieldConfig, RecordWithId, Status } from "@/types";
import { ApiError } from "@/utils/apiClient";
import { toDateInputValue } from "@/utils/format";
import type { ApiCollection } from "@/utils/useApiCollection";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { SearchBar } from "@/components/ui/SearchBar";
import { DataTable } from "@/components/ui/DataTable";
import { Modal } from "@/components/ui/Modal";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { Field } from "@/components/ui/Field";
import { SkeletonTable } from "@/components/ui/Skeleton";
import { Plus } from "lucide-react";

export interface MasterViewProps<T extends RecordWithId> {
  title: string;
  desc: string;
  /** The form's fields — or a function of the current form values, for dependent options (e.g. Location by Country). */
  fields: FieldConfig[] | ((form: Record<string, unknown>) => FieldConfig[]);
  columns: ColumnConfig<T>[];
  collection: ApiCollection<T>;
  /** Set false for records with no Active/Inactive status (e.g. pricing, expenses). */
  hasStatus?: boolean;
  footer?: (rows: T[]) => ReactNode;
  /** Opens the "new" modal as soon as this screen mounts — e.g. arriving here from another screen's "add new" shortcut. */
  autoOpenNew?: boolean;
  /** Pre-fills every "new" form — both a manual "+ New" click and an `autoOpenNew` arrival — e.g. sensible defaults for select fields, or a name typed elsewhere. */
  initialNewValues?: Record<string, unknown>;
  /** Return false to hide a row's delete button. */
  canDelete?: (row: T) => boolean;
  /** Hides a row's edit button when it returns false. */
  canEdit?: (row: T) => boolean;
  /** Disable a field in the edit form, given the row as currently saved (undefined when adding). */
  isFieldDisabled?: (fieldKey: string, savedRow: T | undefined) => boolean;
  /** Asks "Are you sure?" before the table's Active/Inactive badge click actually flips the status. Off by default — most screens' status toggle is low-stakes enough not to need it. */
  confirmStatusToggle?: boolean;
  /** Overrides the status shown in the table (defaults to `row.status`). Anything other than Active/Inactive (e.g. a container's "Stuffed") shows as a plain, non-clickable badge. */
  statusOf?: (row: T) => string | undefined;
  /** View-only master data (e.g. seeded countries): no New, edit, delete or status toggle. */
  readOnly?: boolean;
}

const STATUS_FIELD: FieldConfig = { key: "status", label: "Status", type: "select", options: ["Active", "Inactive"] };

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

export function MasterView<T extends RecordWithId>({
  title,
  desc,
  fields: fieldsProp,
  columns,
  collection,
  hasStatus = true,
  footer,
  autoOpenNew = false,
  initialNewValues,
  canDelete,
  canEdit,
  isFieldDisabled,
  confirmStatusToggle = false,
  statusOf = (row) => (row as { status?: string }).status,
  readOnly = false,
}: MasterViewProps<T>) {
  const { items: rows, loading, error: loadError, create, update, remove } = collection;
  const [query, setQuery] = useState("");
  // Lazy initializers so an `autoOpenNew` arrival (e.g. from another screen's
  // "add new" shortcut) opens the modal on the very first render, with no
  // effect-driven setState needed.
  const [modalRow, setModalRow] = useState<string | "new" | null>(() => (autoOpenNew ? "new" : null));
  const [form, setForm] = useState<Record<string, unknown>>(() => ({
    ...(hasStatus ? { status: "Active" as Status } : {}),
    ...(autoOpenNew ? initialNewValues : undefined),
  }));
  const fields = typeof fieldsProp === "function" ? fieldsProp(form) : fieldsProp;
  const setField = (key: string, value: unknown) => {
    const cleared = Object.fromEntries((fields.find((f) => f.key === key)?.clears ?? []).map((k) => [k, ""]));
    setForm({ ...form, ...cleared, [key]: value });
  };
  const [formError, setFormError] = useState("");
  const [saveAttempt, setSaveAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  // Which row's delete/status-toggle request is currently in flight — DataTable dims that
  // row's action so a second click can't fire while the first is still saving.
  const [busyRowId, setBusyRowId] = useState<string | null>(null);
  // Set (via a status-badge click) while `confirmStatusToggle` is waiting on its
  // app-styled confirm dialog, rather than a plain `window.confirm()`.
  const [statusConfirmRow, setStatusConfirmRow] = useState<T | null>(null);

  const filtered = useMemo(() => {
    if (!query.trim()) return rows;
    const q = query.toLowerCase();
    return rows.filter((row) => Object.values(row).some((v) => String(v).toLowerCase().includes(q)));
  }, [rows, query]);

  const openNew = (values?: Record<string, unknown>) => {
    setForm({ ...(hasStatus ? { status: "Active" as Status } : {}), ...values });
    setModalRow("new");
    setFormError("");
  };
  const openEdit = (row: T) => {
    const raw = row as unknown as Record<string, unknown>;
    // Date fields need `YYYY-MM-DD` to populate an <input type="date">,
    // but the API returns full ISO timestamps.
    const withDateFields = { ...raw };
    for (const f of fields) {
      if (f.type === "date") withDateFields[f.key] = toDateInputValue(raw[f.key]);
    }
    setForm(withDateFields);
    setModalRow(row.id);
    setFormError("");
  };
  const close = () => setModalRow(null);

  const save = async () => {
    setSaveAttempt((n) => n + 1);
    for (const f of fields) {
      if (f.required && !String(form[f.key] ?? "").trim()) {
        setFormError(`${f.label} is required.`);
        return;
      }
      // Case- and space-insensitive, so "packet", " PACKET " and "P ACKET" all clash with "PACKET".
      const normalize = (v: unknown) => String(v ?? "").replace(/\s+/g, "").toLowerCase();
      const value = normalize(form[f.key]);
      const isDuplicate = (row: T) =>
        row.id !== modalRow && normalize((row as unknown as Record<string, unknown>)[f.key]) === value;
      if (f.unique && value && rows.some(isDuplicate)) {
        setFormError(`${f.label} already exists.`);
        return;
      }
      // Runs on Edit as well as Add — a record saved before a rule existed must be fixed before it saves again.
      const raw = String(form[f.key] ?? "").trim();
      const invalid = f.validate && raw ? f.validate(raw) : null;
      if (invalid) {
        setFormError(invalid);
        return;
      }
    }
    // Validated fields are saved exactly as checked — trimmed, so no stray edge spaces reach the API.
    const payload = { ...form };
    for (const f of fields) {
      if (f.validate && typeof payload[f.key] === "string") payload[f.key] = (payload[f.key] as string).trim();
    }
    setSaving(true);
    try {
      if (modalRow === "new") await create(payload);
      else await update(modalRow as string, payload);
      close();
    } catch (err) {
      setFormError(errorMessage(err, "Something went wrong. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (row: T) => {
    const label = (row as { name?: string; code?: string }).name || (row as { code?: string }).code || row.id;
    if (!window.confirm(`Remove ${label}?`)) return;
    setBusyRowId(row.id);
    try {
      await remove(row.id);
    } catch (err) {
      alert(errorMessage(err, "Failed to delete."));
    } finally {
      setBusyRowId(null);
    }
  };

  const doToggleStatus = async (row: T) => {
    const current = (row as { status?: Status }).status;
    const next = current === "Active" ? "Inactive" : "Active";
    setBusyRowId(row.id);
    try {
      await update(row.id, { status: next });
    } catch (err) {
      alert(errorMessage(err, "Failed to update status."));
    } finally {
      setBusyRowId(null);
    }
  };
  const toggleStatus = (row: T) => (confirmStatusToggle ? setStatusConfirmRow(row) : doToggleStatus(row));
  const confirmToggleStatus = async () => {
    if (!statusConfirmRow) return;
    await doToggleStatus(statusConfirmRow);
    setStatusConfirmRow(null);
  };

  const allColumns: ColumnConfig<T>[] = hasStatus
    ? [
        ...columns,
        {
          key: "status",
          label: "Status",
          render: (row) => {
            const status = statusOf(row);
            // Only Active/Inactive toggle — any other status is set elsewhere and shown read-only.
            if (readOnly || (status && status !== "Active" && status !== "Inactive")) return <Badge value={status} />;
            return (
              <span
                onClick={() => busyRowId !== row.id && toggleStatus(row)}
                style={
                  busyRowId === row.id
                    ? { cursor: "default", opacity: 0.5, pointerEvents: "none" }
                    : { cursor: "pointer" }
                }
              >
                <Badge value={status} />
              </span>
            );
          },
        },
      ]
    : columns;

  return (
    <div className="cc-card">
      <div className="cc-panel-head">
        <div>
          <div className="cc-panel-title">{title}</div>
          <div className="cc-panel-desc">{desc}</div>
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <SearchBar value={query} onChange={setQuery} />
          {!readOnly && (
            <Button variant="primary" onClick={() => openNew(initialNewValues)}>
              <Plus size={15} /> New
            </Button>
          )}
        </div>
      </div>
      {loadError && <div className="cc-alert-error" style={{ margin: "14px 18px 0" }}>{loadError}</div>}
      {loading ? (
        <SkeletonTable columns={allColumns.length + 1} />
      ) : (
        <DataTable
          columns={allColumns}
          rows={filtered}
          onEdit={readOnly ? undefined : openEdit}
          onDelete={readOnly ? undefined : handleDelete}
          canDelete={canDelete}
          canEdit={canEdit}
          busyRowId={busyRowId}
        />
      )}
      {footer?.(rows)}
      {modalRow && (
        <Modal title={modalRow === "new" ? `Add ${title}` : `Edit ${title}`} onClose={close} onSubmit={save} submitting={saving}>
          {fields.map((f) => (
            <Field
              key={f.key}
              field={isFieldDisabled?.(f.key, rows.find((r) => r.id === modalRow)) ? { ...f, disabled: true } : f}
              value={form[f.key]}
              onChange={setField}
            />
          ))}
          {/* New records are always created Active (see `openNew`); status is only changed via Edit. */}
          {hasStatus && modalRow !== "new" && (
            <Field field={STATUS_FIELD} value={form.status} onChange={(k, v) => setForm({ ...form, [k]: v })} />
          )}
          {/* Keyed by save attempt so a repeated Save replays the fade-in instead of looking unresponsive. */}
          {formError && (
            <div key={saveAttempt} className="cc-alert-error" role="alert">
              {formError}
            </div>
          )}
        </Modal>
      )}
      {statusConfirmRow && (
        <ConfirmModal
          title="Change status?"
          message={`Are you sure you want to change the status to ${
            (statusConfirmRow as unknown as { status?: Status }).status === "Active" ? "Inactive" : "Active"
          }?`}
          confirmLabel="Yes, change it"
          submitting={busyRowId === statusConfirmRow.id}
          onConfirm={confirmToggleStatus}
          onCancel={() => setStatusConfirmRow(null)}
        />
      )}
    </div>
  );
}
