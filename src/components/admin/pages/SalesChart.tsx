import React, { useMemo } from "react";
import type { Booking } from "../../../services/backendService";
import { useAdmin } from "../AdminContext";
import SalesTrend, { type Range } from "./SalesTrend";

/** Paid tickets or sales over time, from the admin portal's orders. */
export default function SalesChart({ bookings, title, start }: { bookings: Booking[]; title?: string; start?: Range }) {
  const { bookingValue, currency } = useAdmin();
  const points = useMemo(
    () =>
      bookings
        .filter((b) => b.paymentStatus === "paid" && b.bookingStatus !== "cancelled")
        .map((b) => ({ t: new Date(b.createdAt).getTime(), tickets: Number(b.quantity) || 1, sales: b.paymentMethod === "complimentary" ? 0 : bookingValue(b) })),
    [bookings, bookingValue],
  );
  return <SalesTrend points={points} currency={currency} title={title} start={start} />;
}
