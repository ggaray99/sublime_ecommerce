import { formatPrice } from "../../lib/format.ts";

/** Quote and payment amounts: cents are shown when there are some, so a pending balance never rounds away. */
export function formatMinor(minor: number): string {
  const cents = Math.abs(minor % 100);
  if (!cents) return formatPrice(minor / 100);
  return `${formatPrice((minor - (minor % 100)) / 100)},${String(cents).padStart(2, "0")}`;
}
