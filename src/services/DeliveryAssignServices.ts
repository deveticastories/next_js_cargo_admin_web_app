/**
 * Delivery partner assignment for a stuffed booking going outside the UAE —
 * cargo-backend's `/delivery-assigns` module. `booking` and `deliveryPartner`
 * are refs there (populated on every read); the form picks the booking by its
 * code and the partner by name, so both are resolved to ids on write, the same
 * way Pickup assign resolves its transport (see `PickupAssignServices.ts`).
 *
 * The booking dropdown only offers `GET /bookings/outside-uae` — stuffed
 * bookings (in a Stuffed container) whose receiver's country isn't the UAE.
 */
import type { DeliveryAssign } from "@/types";
import { ApiError, http } from "./httpClient";
import { createCrudService, fallbackCode, resolveIdByName, statusToBool, statusToStr, type BackendDoc, type EntityService } from "./entityHelpers";
import { API_ENDPOINTS } from "@/constants/ApiConstants";

function refField(ref: unknown, field: string, submitted: unknown): string {
  if (ref && typeof ref === "object" && field in ref) return String((ref as Record<string, unknown>)[field] ?? "");
  return typeof submitted === "string" ? submitted : "";
}

function refId(ref: unknown): string {
  if (ref && typeof ref === "object" && "_id" in ref) return String((ref as { _id: unknown })._id);
  return typeof ref === "string" ? ref : "";
}

function toFrontend(doc: BackendDoc, submitted?: Record<string, unknown>): DeliveryAssign {
  return {
    id: doc._id,
    code: fallbackCode("DLA", doc._id),
    booking: refField(doc.booking, "bookingId", submitted?.booking),
    bookingRef: refId(doc.booking),
    deliveryPartner: refField(doc.deliveryPartner, "name", submitted?.deliveryPartner),
    lrNumber: String(doc.lrNumber ?? ""),
    expectedDeliveryDate: String(doc.expectedDeliveryDate ?? submitted?.expectedDeliveryDate ?? ""),
    amount: Number(doc.amount ?? 0),
    status: statusToStr(doc.status),
  };
}

async function toBackend(body: Record<string, unknown>) {
  const payload: Record<string, unknown> = {
    lrNumber: body.lrNumber,
    expectedDeliveryDate: body.expectedDeliveryDate || undefined,
    amount: body.amount !== undefined && body.amount !== "" ? Number(body.amount) : undefined,
  };
  if (body.booking) {
    payload.booking = await resolveIdByName(API_ENDPOINTS.BOOKINGS.BASE, "bookingList", String(body.booking), "bookingId");
    if (!payload.booking) throw new ApiError(`Booking ${body.booking} wasn't found.`, 400);
  }
  if (body.deliveryPartner) {
    payload.deliveryPartner = await resolveIdByName(API_ENDPOINTS.DELIVERY_PARTNERS.BASE, "deliveryPartners", String(body.deliveryPartner));
    if (!payload.deliveryPartner) throw new ApiError(`Delivery partner ${body.deliveryPartner} wasn't found.`, 400);
  }
  const status = statusToBool(body.status);
  if (status !== undefined) payload.status = status;
  return payload;
}

export const DeliveryAssignServices: EntityService<DeliveryAssign> = createCrudService<DeliveryAssign>({
  basePath: API_ENDPOINTS.DELIVERY_ASSIGNS.BASE,
  listKey: "deliveryAssigns",
  itemKey: "deliveryAssign",
  toFrontend,
  toBackend,
});

/** A stuffed booking going outside the UAE — one option of Delivery assign's Booking dropdown. */
export interface OutsideUaeBooking {
  id: string;
  code: string;
  sender: string;
  receiver: string;
  receiverLocation: string;
  receiverCountry: string;
}

const nameOf = (ref: unknown, field = "name") =>
  ref && typeof ref === "object" && field in ref ? String((ref as Record<string, unknown>)[field] ?? "") : "";

/** `GET /bookings/outside-uae` — the aggregation adds `senderDetails`, `receiverDetails` and `receiverCountry` to each booking. */
export async function getBookingsOutsideUAE(): Promise<OutsideUaeBooking[]> {
  const res = await http.get<{ data?: BackendDoc[] }>(API_ENDPOINTS.BOOKINGS.OUTSIDE_UAE);
  return (res.data ?? []).map((doc) => ({
    id: doc._id,
    code: String(doc.bookingId ?? doc._id),
    sender: nameOf(doc.senderDetails),
    receiver: nameOf(doc.receiverDetails),
    receiverLocation: nameOf(doc.receiverDetails, "location"),
    receiverCountry: nameOf(doc.receiverCountry),
  }));
}
