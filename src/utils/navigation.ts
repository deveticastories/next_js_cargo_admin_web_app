/**
 * Sidebar navigation and page-title config for the Cargo Admin panel.
 *
 * Adding a new screen only requires: a new entry in `NAV`, a matching
 * `[href]: [title, subtitle]` line in `PAGE_TITLES`, and the route folder
 * under `src/app/admin`. `AppShell`/`Sidebar`/`Topbar` read both of these
 * — no other file needs to change.
 */

import type { LucideIcon } from "lucide-react";
import {
  LayoutDashboard, Users, UsersRound, Warehouse, Globe, Truck, Bike, Tags,
  ClipboardList, CalendarPlus, PackagePlus, PackageCheck, Boxes, Ship, ArrowRightLeft, PackageOpen,
  FileText, Wallet, Send, Receipt, ReceiptText, BarChart3, Package2, Shirt, Ruler,
} from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
}

export interface NavGroup {
  group: string;
  items: NavItem[];
}

export const NAV: NavGroup[] = [
  { group: "Overview", items: [{ href: "/admin", label: "Dashboard", icon: LayoutDashboard }] },
  {
    group: "Masters",
    items: [
      { href: "/admin/team", label: "Team", icon: Users },
      { href: "/admin/customers", label: "Customers", icon: UsersRound },
      { href: "/admin/stores", label: "Stores", icon: Warehouse },
      { href: "/admin/country", label: "Country", icon: Globe },
      { href: "/admin/delivery-partners", label: "Delivery partners", icon: Truck },
      { href: "/admin/pickup-partners", label: "Pickup partners", icon: Bike },
      { href: "/admin/pricing", label: "Pricing", icon: Tags },
      { href: "/admin/products", label: "Product", icon: Package2 },
      { href: "/admin/fabrics", label: "Fabric", icon: Shirt },
      { href: "/admin/units", label: "Unit", icon: Ruler },
    ],
  },
  {
    group: "Operations",
    items: [
      { href: "/admin/pickup-assign", label: "Pickup assign", icon: ClipboardList },
      { href: "/admin/pre-booking", label: "Pre-booking", icon: CalendarPlus },
      { href: "/admin/booking", label: "Booking", icon: PackagePlus },
      { href: "/admin/ready-to-ship", label: "Package ready", icon: PackageCheck },
      { href: "/admin/repacking", label: "Repacking", icon: Boxes },
      { href: "/admin/containers", label: "Containers", icon: Ship },
      { href: "/admin/ready-to-stuff", label: "Ready to stuff", icon: PackageOpen },
      { href: "/admin/stuffing", label: "Stuffing", icon: ArrowRightLeft },
      { href: "/admin/delivery-assign", label: "Delivery assign", icon: Send },
    ],
  },
  {
    group: "Finance",
    items: [
      { href: "/admin/invoicing", label: "Invoicing", icon: FileText },
      { href: "/admin/credit-note", label: "Credit note", icon: Wallet },
      { href: "/admin/expenses", label: "Daily expense", icon: Receipt },
      { href: "/admin/receipt-entry", label: "Receipt Entry", icon: ReceiptText },
    ],
  },
  { group: "Reports", items: [{ href: "/admin/reports", label: "Reports", icon: BarChart3 }] },
];

/** "Group / Label" for the topbar breadcrumb, e.g. "Masters / Stores". */
export function getBreadcrumb(pathname: string): string {
  for (const group of NAV) {
    const item = group.items.find((i) => i.href === pathname);
    if (item) return `${group.group} / ${item.label}`;
  }
  return "Cargo Admin";
}

/** `[title, subtitle]` for the page head, keyed by pathname. */
export const PAGE_TITLES: Record<string, [string, string]> = {
  "/admin": ["Dashboard", "A quick look at today's operations"],
  "/admin/team": ["Team", "Admins and employees who use this admin panel"],
  "/admin/customers": ["Customers", "Senders who book shipments and receivers who collect them"],
  "/admin/stores": ["Stores", "Kochi and UAE store locations"],
  "/admin/country": ["Country", "Predefined countries and their locations"],
  "/admin/delivery-partners": ["Delivery partners", "Last-mile delivery vendors at the receiving end"],
  "/admin/pickup-partners": ["Pickup partners", "Third-party partners who collect bundles from senders"],
  "/admin/pricing": ["Pricing", "Route-wise price per unit of measure"],
  "/admin/products": ["Product", "Product names used in Repacking and Package ready packing lists"],
  "/admin/fabrics": ["Fabric", "Fabrics used in Repacking and Package ready packing lists"],
  "/admin/units": ["Unit", "Units of measure used on packing-list product lines"],
  "/admin/pickup-assign": ["Pickup assign", "Assign a transport and LR number to a collection run"],
  "/admin/pre-booking": ["Pre-booking", "Book a shipment in before the receiver is known"],
  "/admin/booking": ["Booking", "Create and track shipment bookings"],
  "/admin/ready-to-ship": ["Package ready", "Pack bundles and download the shipping list"],
  "/admin/repacking": ["Repacking", "Repack bundles before they move to ready to ship"],
  "/admin/containers": ["Container management", "Track containers moving between Kochi and the UAE"],
  "/admin/ready-to-stuff": ["Ready to stuff", "Ready-to-ship bookings waiting to be loaded into a container"],
  "/admin/stuffing": ["Stuffing", "Load ready-to-ship bookings into a container"],
  "/admin/delivery-assign": ["Delivery assign", "Assign a delivery partner and LR number to a stuffed booking going outside the UAE"],
  "/admin/invoicing": ["Invoicing", "Generate invoices and delivery notes"],
  "/admin/credit-note": ["Credit note", "Petty cash fund, carried forward month to month"],
  "/admin/expenses": ["Daily expense", "Log day-to-day operational spends"],
  "/admin/receipt-entry": ["Receipt Entry", "Record payments received from customers"],
  "/admin/reports": ["Reports", "Stuffed bookings by container, country, customer and delivery partner"],
};
