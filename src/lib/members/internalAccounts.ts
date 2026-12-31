/** Fixed internal accounts. They can log in and receive dividends, but stay off the power leaderboard. */
export const INTERNAL_ACCOUNT_NAMES = ["战盟基金", "流拍", "测试"] as const;

export function isInternalAccountName(name: string | null | undefined) {
  return INTERNAL_ACCOUNT_NAMES.includes(
    (name ?? "").trim() as (typeof INTERNAL_ACCOUNT_NAMES)[number],
  );
}
