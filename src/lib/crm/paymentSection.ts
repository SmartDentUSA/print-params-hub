/** Disabled sections retain their draft, but contribute no payment conditions. */
export function paymentSection<T>(enabled: boolean, draft: T, empty: T): T {
  return enabled ? draft : empty;
}
