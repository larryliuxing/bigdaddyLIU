/** Whole-number tax that can be written into the guild fund ledger. */
export function auctionTaxFundAmount(tax: number): number | null {
  if (!Number.isFinite(tax) || tax <= 0) return null;
  const rounded = Math.round(tax);
  if (rounded < 1) return null;
  return rounded;
}

export function filterBalancesByQuery<T extends { memberName: string }>(
  balances: readonly T[],
  query: string,
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...balances];
  return balances.filter((balance) =>
    balance.memberName.toLowerCase().includes(q),
  );
}

export function formatBalanceAmount(amount: number): string {
  const rounded = Math.round(amount * 100) / 100;
  const cents = Math.abs(rounded - Math.trunc(rounded)) >= 0.005;
  return rounded.toLocaleString("zh-CN", {
    minimumFractionDigits: cents ? 2 : 0,
    maximumFractionDigits: cents ? 2 : 0,
  });
}
