// USD → local conversion rates for the server. Must mirror src/currency.ts so
// the amount charged always equals the total shown on screen.
export const USD_RATES: Record<string, number> = {
  USD: 1,
  GBP: 0.78,
  PKR: 280,
};

/** The smallest card payment Stripe takes, in the currency's minor unit
 *  (cents, pence, paisa). PKR follows Stripe's USD 0.50 minimum. */
export const MIN_CHARGE_MINOR: Record<string, number> = {
  USD: 50,
  GBP: 30,
  PKR: 14000,
};
