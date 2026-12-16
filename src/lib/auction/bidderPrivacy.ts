export const ANONYMOUS_BIDDER = "匿名用户";

export function anonymousBidderLabel(isSelf: boolean): string {
  return isSelf ? `${ANONYMOUS_BIDDER}（我）` : ANONYMOUS_BIDDER;
}

function who(name: string, selfName: string | null): string {
  return anonymousBidderLabel(Boolean(selfName) && name === selfName);
}

/**
 * Hide bidder names in the live event log. Item names inside the message stay.
 * After the session ends, callers should keep the original text.
 */
export function maskAuctionEventMessage(
  message: string,
  rosterNames: readonly string[],
  selfName: string | null,
): string {
  const roster = new Set(rosterNames.filter(Boolean));

  const bid = message.match(/^(.*) 出价 ¥([^（]+)（(.*)）$/);
  if (bid && roster.has(bid[1])) {
    return `${who(bid[1], selfName)} 出价 ¥${bid[2]}（${bid[3]}）`;
  }

  const sold = message.match(/^(.*) 成交 ¥([^，]+)，得主 ([^（]+)(.*)$/);
  if (sold && roster.has(sold[3])) {
    return `${sold[1]} 成交 ¥${sold[2]}，得主 ${who(sold[3], selfName)}${sold[4]}`;
  }

  const big = message.match(/^大哥(.+)牛逼！(.*)$/);
  if (big && roster.has(big[1])) {
    return `大哥${who(big[1], selfName)}牛逼！${big[2]}`;
  }

  const rich = message.match(/^(.+)豪掷：(.*)$/);
  if (rich && roster.has(rich[1])) {
    return `${who(rich[1], selfName)}豪掷：${rich[2]}`;
  }

  const mid = message.match(/^(.+)出价：(.*)$/);
  if (mid && roster.has(mid[1])) {
    return `${who(mid[1], selfName)}出价：${mid[2]}`;
  }

  const roll = message.match(/^(.+) 掷出 (\d+) 点$/);
  if (roll && roster.has(roll[1])) {
    return `${who(roll[1], selfName)} 掷出 ${roll[2]} 点`;
  }

  return message;
}
