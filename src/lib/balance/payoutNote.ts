export const BALANCE_NOTE_HOLD = "hold";
export const BALANCE_NOTE_TRANSFER = "transfer";
export const BALANCE_NOTE_UNSET = "unset";

export type BalancePayoutNoteKind =
  | typeof BALANCE_NOTE_HOLD
  | typeof BALANCE_NOTE_TRANSFER
  | typeof BALANCE_NOTE_UNSET;

export const BALANCE_NOTE_HOLD_LABEL = "攒着买东西无需天天转账";
export const BALANCE_NOTE_TRANSFER_LABEL =
  "请备注支付宝账号/或者微信，超过二十管理员会尽快转账";
export const BALANCE_NOTE_UNSET_LABEL = "未填写";

export const BALANCE_NOTE_ACCOUNT_MAX = 40;

export function normalizeBalancePayoutNote(
  value: unknown,
): BalancePayoutNoteKind {
  if (value === BALANCE_NOTE_HOLD || value === BALANCE_NOTE_TRANSFER) {
    return value;
  }
  return BALANCE_NOTE_UNSET;
}

/** Alipay account or WeChat id. Empty when the member is not asking for a transfer. */
export function normalizeBalancePayoutAccount(value: unknown): string {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();
}

export function adminBalanceNoteText(
  note: BalancePayoutNoteKind,
  account: string | null | undefined,
): string {
  if (note === BALANCE_NOTE_HOLD) return BALANCE_NOTE_HOLD_LABEL;
  if (note === BALANCE_NOTE_TRANSFER) {
    const cleaned = normalizeBalancePayoutAccount(account);
    if (!cleaned) return BALANCE_NOTE_TRANSFER_LABEL;
    return `支付宝/微信：${cleaned}（超过二十尽快转账）`;
  }
  return BALANCE_NOTE_UNSET_LABEL;
}
