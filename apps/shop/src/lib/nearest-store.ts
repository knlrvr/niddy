export type StoreLocation = { id: string; name: string; postcode: string };

/** The store whose postcode is numerically closest: a stand-in for real distance. */
export function nearestStore<T extends StoreLocation>(stores: T[], postcode: string): T | undefined {
  if (!/^\d{5}$/.test(postcode)) return undefined;
  const target = Number(postcode);
  return [...stores].sort((a, b) => Math.abs(Number(a.postcode) - target) - Math.abs(Number(b.postcode) - target))[0];
}
