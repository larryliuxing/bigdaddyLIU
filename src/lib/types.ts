import type { AuctionAlliance } from "./auction/alliance";

export type { AuctionAlliance };
export type MemberRole = "normal" | "officer" | "leader";
export type MemberStatus = "active" | "exited";

export interface Member {
  id: number;
  name: string;
  role: MemberRole;
  status: MemberStatus;
  hasPassword: boolean;
  /** May click 已击杀 / 未刷新 on the boss timer. Granted in the admin member list. */
  bossTimerAdmin: boolean;
  createdAt: string;
  exitedAt: string | null;
}

/** Admin member row. Login IP stays off the public member list. */
export interface AdminMember extends Member {
  loginIp: string | null;
  /** Other active members whose last login IP matches this one. */
  sameLoginNames: string[];
}

export interface MemberRow {
  id: number;
  name: string;
  role: MemberRole;
  status: MemberStatus;
  password_hash: string | null;
  boss_timer_admin: number;
  last_login_ip?: string | null;
  created_at: string;
  exited_at: string | null;
}

export type SessionUser =
  | { type: "member"; id: number; name: string; role: MemberRole }
  | { type: "admin"; username: string };

export type ItemQuality =
  | "white"
  | "green"
  | "blue"
  | "purple"
  | "orange"
  | "pink"
  | "gold"
  | "special_pink";

export type AuctionSessionStatus =
  | "draft"
  | "scheduled"
  | "live"
  | "ended";

export type AuctionItemStatus =
  | "pending"
  | "active"
  | "voting"
  | "rolling"
  | "sold"
  | "unsold"
  | "cancelled";

export interface AuctionSettings {
  id: number;
  defaultStartTime: string; // HH:MM
  durationMinutes: number;
  bidExtensionSeconds: number;
  soundEnabledDefault: boolean;
}

export interface AuctionSession {
  id: number;
  status: AuctionSessionStatus;
  scheduledStart: string | null;
  startedAt: string | null;
  endsAt: string | null;
  durationMinutes: number;
  /** Fraction of sold price taken as tax for this session (0–0.1). */
  taxRate: number;
  currentItemId: number | null;
  note: string | null;
  createdAt: string;
}

export interface AuctionSessionSummary extends AuctionSession {
  itemCount: number;
}

export interface AuctionItem {
  id: number;
  sessionId: number;
  name: string;
  /** Which guild the lot belongs to. Null on lots listed before this choice existed. */
  alliance: AuctionAlliance | null;
  quality: ItemQuality;
  startPrice: number;
  bidIncrement: number;
  imageData: string | null;
  sortOrder: number;
  status: AuctionItemStatus;
  currentPrice: number;
  winnerMemberId: number | null;
  winnerName: string | null;
  soldPrice: number | null;
  /**
   * Balance spent on this sale. Null means this auction does not spend
   * balance (sessions that already existed). Zero means it does, and the
   * winner had nothing to spend.
   */
  balanceApplied: number | null;
  /** Admin marked this sold lot as already handed to the winner. */
  handedOut: boolean;
  activatedAt: string | null;
  /** Per-lot close time. Last-minute bids only push this item out. */
  endsAt: string | null;
  closedAt: string | null;
  dividendMemberIds: number[];
  dividendMemberNames: string[];
  /** Pink items: bid floor / ceiling. Null for normal items. */
  bidMin: number | null;
  bidMax: number | null;
  /**
   * Ordinary lots: bid ceiling. Null means no cap.
   * The bid that reaches it stops the auction and starts a 1–100 roll.
   */
  priceCap: number | null;
  /** Highest price-cap roll currently on the table. No name attached. */
  highRollPoints?: number | null;
  voteEndsAt: string | null;
  rollEndsAt: string | null;
  /** Seconds until this lot's bid / vote / roll clock ends. */
  remainingSeconds?: number | null;
  /** Latest bid per participant (pink), visible to the room. */
  standingBids?: Array<{
    memberId: number;
    memberName: string;
    amount: number;
  }>;
  voteCastCount?: number;
  voteNeed?: number;
  myVoteCandidateId?: number | null;
  myRollPoints?: number | null;
  tiedMemberIds?: number[];
  rolls?: Array<{ memberId: number; memberName: string; points: number }>;
  /** Current high bidder (live); always real name, never anonymous. */
  leadingBidderId?: number | null;
  leadingBidderName?: string | null;
  /** Historical sold prices for the same item name. */
  priceStats?: ItemPriceStats | null;
  /** True when a screenshot is stored; fetch via /api/auction/item-image. */
  hasImage?: boolean;
}

/** Aggregated sale history for identical item names. */
export interface ItemPriceStats {
  name: string;
  count: number;
  high: number;
  low: number;
  avg: number;
}

/** Previously used auction item, for search-and-reuse when adding lots. */
export interface ItemCatalogEntry {
  name: string;
  quality: ItemQuality;
  lastStartPrice: number;
  lastBidIncrement: number;
  lastBidMin: number | null;
  lastBidMax: number | null;
  lastSoldPrice: number | null;
  useCount: number;
  /** Latest lot that stored a screenshot for this name. Null when none. */
  imageItemId: number | null;
}

export interface AuctionBid {
  id: number;
  sessionId: number;
  itemId: number;
  memberId: number;
  memberName: string;
  amount: number;
  isAnonymous: boolean;
  createdAt: string;
}

export interface AuctionEvent {
  id: number;
  sessionId: number;
  kind: string;
  message: string;
  createdAt: string;
}

export interface DividendEntry {
  id: number;
  sessionId: number;
  memberId: number | null;
  memberName: string;
  amount: number;
  isTemporary: boolean;
  note: string | null;
  belowThreshold?: boolean;
}

/** Per-item per-person dividend share (persisted, public). */
export interface ItemDividendLine {
  id: number;
  sessionId: number;
  itemId: number;
  itemName: string;
  memberId: number | null;
  memberName: string;
  soldPrice: number;
  taxRate: number;
  taxAmount: number;
  poolAmount: number;
  shareAmount: number;
  isTemporary: boolean;
  belowThreshold?: boolean;
}

export interface ItemDividendGroup {
  itemId: number;
  itemName: string;
  soldPrice: number;
  taxRate: number;
  taxAmount: number;
  poolAmount: number;
  lines: ItemDividendLine[];
}

export interface MemberBalanceItem {
  itemName: string;
  shareAmount: number;
}

/** One auction's unpaid shares for a member. */
export interface MemberBalanceSession {
  sessionId: number;
  label: string;
  amount: number;
  items: MemberBalanceItem[];
}

export interface MemberBalance {
  memberId: number;
  memberName: string;
  status: "active" | "exited";
  amount: number;
  /** hold = keep the money for later purchases. transfer = pay out via Alipay/WeChat. unset = not chosen. */
  payoutNote: "hold" | "transfer" | "unset";
  /** Filled only when payoutNote is transfer. */
  payoutAccount: string | null;
  sessions: MemberBalanceSession[];
}

export type MemberBalanceLedgerKind = "dividend" | "settle" | "offset";

/** One line on the member balance page: credit, cash settlement, or auction offset. */
export interface MemberBalanceLedgerEntry {
  id: string;
  kind: MemberBalanceLedgerKind;
  at: string | null;
  label: string;
  title: string;
  detail: string | null;
  amount: number;
  items: MemberBalanceItem[];
}

export interface DividendSummary {
  soldCount: number;
  grossSales: number;
  taxRate: number;
  taxTotal: number;
  dividendPool: number;
  payoutTotal: number;
  temporaryTotal: number;
}

export interface DividendReport {
  session: AuctionSession | null;
  calculated: boolean;
  taxRate: number;
  itemGroups: ItemDividendGroup[];
  totals: DividendEntry[];
  summary: DividendSummary;
  belowThresholdMemberIds: number[];
  /** Whether profession combat-power lines currently decide dividend eligibility. */
  powerFilterEnabled?: boolean;
  /** Admin locked this session's combat-power eligibility for dividends. */
  powerLocked?: boolean;
  /** Leaderboard passing line as percent of average combat power. */
  thresholdPercent?: number;
}

export interface AuctionRoomState {
  settings: AuctionSettings;
  session: AuctionSession | null;
  items: AuctionItem[];
  /** All items currently open for bidding. */
  activeItems: AuctionItem[];
  /** @deprecated use activeItems; kept as first active for compatibility */
  activeItem: AuctionItem | null;
  /** Minimum next bid keyed by item id */
  minNextBids: Record<number, number>;
  /** @deprecated use minNextBids */
  minNextBid: number | null;
  recentEvents: AuctionEvent[];
  recentBids: AuctionBid[];
  serverNow: string;
  remainingSeconds: number | null;
  /** Countdown caption: 本场剩余 / 投票剩余 / 掷点剩余 / 距开始 */
  remainingLabel?: string;
  dividends: DividendEntry[];
  dividendsCalculated: boolean;
  dividendReport?: DividendReport | null;
  /** Winner keys the admin has marked as paid for this ended session. */
  paidWinnerKeys?: string[];
}

export interface LeaderboardEntry {
  id: number;
  memberId: number;
  memberName: string;
  combatPower: number;
  /** Class chosen when this power screenshot was submitted. */
  profession: string | null;
  ocrName: string;
  /** Whether a verification screenshot is stored (full image fetched on demand). */
  hasImage: boolean;
  role: MemberRole;
  updatedAt: string;
  rank: number;
  belowThreshold: boolean;
  /** Currently drawn for a random combat-power spot check. */
  spotCheckSelected?: boolean;
  /** Beijing date this member passed the current spot-check round. */
  spotCheckPassedOn?: string | null;
}

export interface LeaderboardSpotCheckPerson {
  memberId: number;
  memberName: string;
  combatPower: number;
  rank: number;
}

export interface LeaderboardSpotCheckState {
  selected: LeaderboardSpotCheckPerson[];
  passedCount: number;
  remainingCount: number;
  total: number;
}

export interface LeaderboardMissingMember {
  memberId: number;
  memberName: string;
}

export interface LeaderboardStats {
  count: number;
  average: number;
  threshold: number;
  thresholdRatio: number;
  filterEnabled: boolean;
  uploadEnabled: boolean;
  professionThresholds: Record<string, number | null>;
}

export type BossVoteType = "killed" | "not_spawned";
export type BossVoteRoundStatus = "open" | "passed" | "expired";

export interface Boss {
  id: number;
  name: string;
  color: string;
  spawnRate: number;
  intervalHours: number;
  /** Minutes after the countdown ends before an unclicked boss is auto-marked 未刷新. */
  missGraceMinutes: number;
  lastKillAt: string | null;
  nextSpawnAt: string | null;
  dropsNote: string | null;
  /** Base64 data-URL screenshot of drop table; members can enlarge. */
  dropsImage: string | null;
  /** True when a drops image exists even if omitted from lite payloads. */
  hasDropsImage?: boolean;
  sortOrder: number;
  enabled: boolean;
  remainingSeconds: number | null;
  activeRound: BossVoteRound | null;
  lastMark: BossLastMark | null;
}

export interface BossLastMark {
  voteType: BossVoteType | null;
  at: string;
  members: Array<{ memberId: number; memberName: string }>;
  source: "vote" | "admin";
  adminName?: string;
}

export interface BossVoteRound {
  id: number;
  bossId: number;
  voteType: BossVoteType;
  status: BossVoteRoundStatus;
  startedAt: string;
  expiresAt: string;
  resolvedAt: string | null;
  votes: Array<{ memberId: number; memberName: string; createdAt: string }>;
  voteCount: number;
  remainingSeconds: number;
}

export interface BossChatMessage {
  id: number;
  memberId: number | null;
  memberName: string;
  message: string;
  createdAt: string;
}

export interface BossRoomState {
  bosses: Boss[];
  onlineCount: number;
  chat: BossChatMessage[];
  serverNow: string;
  voteNeed: number;
  voteWindowSeconds: number;
}

export interface GuildFundEntry {
  id: number;
  amount: number;
  transferredAt: string;
  createdBy: string | null;
  /** Source on a deposit, purpose on an outflow. Shown to every member. */
  purpose: string | null;
}

export interface GuildFundDeletion {
  id: number;
  kind: "in" | "out";
  amount: number;
  transferredAt: string;
  deletedAt: string;
  note: string;
  deletedBy: string | null;
  purpose: string | null;
}

export interface GuildFund {
  /** Deposits minus outflows still on the books. Null when nothing is recorded. */
  amount: number | null;
  updatedAt: string | null;
  updatedBy: string | null;
  entries: GuildFundEntry[];
  outflows: GuildFundEntry[];
  /** Removed rows, kept public with the admin's note. */
  deletions: GuildFundDeletion[];
}
