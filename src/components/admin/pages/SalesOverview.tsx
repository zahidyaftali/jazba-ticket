import React, { useMemo } from "react";
import type { Booking } from "../../../services/backendService";
import { useAdmin } from "../AdminContext";
import SalesFigures, { type Range, type SalesPoint } from "./SalesFigures";

/** Sales for a chosen period, from the admin portal's orders. Counts the same
 *  ones as SalesChart: paid and free, without cancelled ones. */
export default function SalesOverview({ bookings, start }: { bookings: Booking[]; start?: Range }) {
  const { bookingValue, currency } = useAdmin();
  const points = useMemo<SalesPoint[]>(
    () =>
      bookings
        .filter((b) => b.paymentStatus === "paid" && b.bookingStatus !== "cancelled")
        .map((b) => {
          const free = b.paymentMethod === "complimentary" || b.paymentMethod === "free";
          return { t: new Date(b.createdAt).getTime(), tickets: Number(b.quantity) || 1, sales: b.paymentMethod === "complimentary" ? 0 : bookingValue(b), free, source: b.source || "" };
        })
        .filter((p) => !isNaN(p.t)),
    [bookings, bookingValue],
  );
  return <SalesFigures points={points} currency={currency} start={start} />;
}
