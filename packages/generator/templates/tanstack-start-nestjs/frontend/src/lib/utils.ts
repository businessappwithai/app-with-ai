import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Render the display label for a referenced record.
 *
 * The Application Dictionary describes a record's label as `ref_label_fields` —
 * a list, because an entity can be identified by more than one column. Name
 * parts are one label and have to read as a name ("James Smith"), while
 * genuinely distinct facts are separated ("ACME-01 · Acme Corporation").
 *
 * Falls back to a person's first/last name, then to the start of the id, so a lookup
 * never renders blank. A uuid is never a name: a label column that is itself a reference
 * the server could not name is left out.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function referenceLabel(
  record: Record<string, unknown>,
  labelFields: string[],
  id: string
): string {
  // The server resolves references into text (a class session is "Yoga · Studio A", not
  // two uuids); what it sent is the label.
  if (typeof record._label === "string" && record._label) return record._label;

  const parts = labelFields
    .map((f) => record[f])
    .filter((v) => v != null && v !== "")
    .map(String)
    .filter((v) => !UUID.test(v));

  if (parts.length) {
    const separator = labelFields.every((f) => /(^|_)name$/.test(f)) ? " " : " · ";
    return parts.join(separator);
  }

  const fullName = [record.first_name, record.last_name].filter(Boolean).map(String).join(" ");
  return fullName || (UUID.test(id) ? `#${id.slice(0, 8)}` : id);
}

/**
 * Where an entity's screen lives: `/sales-order` for `bus_sales_order`.
 *
 * From the table's name, never from its label. The label is what the model's `label:` or an
 * administrator calls it, and the address has to go on naming the table when that changes: a
 * `Product` labelled "Product Catalogue" was linked to `/product-catalogue`, which is no entity.
 */
export function entityPath(tableName: string): string {
  const slug = tableName.replace(/^bus_/, '').replace(/_/g, '-');
  return OWN_PAGES.has(slug) ? `/bus-${slug}` : `/${slug}`;
}

/**
 * Addresses this application keeps for itself, so an entity called Dashboard is at
 * `/bus-dashboard`. The generator names the route files by the same list.
 */
const OWN_PAGES = new Set(['admin', 'api', 'auth', 'chat', 'dashboard', 'index', 'login', 'report']);
