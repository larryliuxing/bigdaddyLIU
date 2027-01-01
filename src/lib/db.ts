import Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import { randomInt } from "crypto";
import fs from "fs";
import path from "path";
import type {
  AuctionBid,
  AuctionEvent,
  AuctionItem,
  AuctionItemStatus,
  AuctionSession,
  AuctionSessionStatus,
  AuctionSessionSummary,
  AuctionSettings,
  DividendEntry,
  DividendReport,
  DividendSummary,
  ItemDividendGroup,
  ItemDividendLine,
  ItemPriceStats,
  GuildFund,
  GuildFundDeletion,
  GuildFundEntry,
  MemberBalance,
  MemberBalanceItem,
  MemberBalanceLedgerEntry,
  MemberBalanceSession,
  ItemQuality,
  ItemCatalogEntry,
  AdminMember,
  Member,
  MemberRole,
  MemberRow,
} from "./types";
import { sameLoginIpNames } from "./clientIp";
import { normalizeAlliance } from "./auction/alliance";
import {
  BALANCE_NOTE_ACCOUNT_MAX,
  normalizeBalancePayoutAccount,
  normalizeBalancePayoutNote,
  type BalancePayoutNoteKind,
} from "./balance/payoutNote";
import type { AuctionAlliance } from "./auction/alliance";
import {
  DEFAULT_AUCTION_TAX_RATE,
  normalizeAuctionTaxRate,
} from "./auction/tax";
import { advanceMissedSpawn, computeTimerFromNow } from "./boss/timer";
import {
  isPinkAuction,
  PINK_ROLL_SECONDS,
  PINK_VOTE_SECONDS,
  pickUnusedRoll,
  resolvePinkContest,
} from "./auction/pink";
import { nextBidFloor, rollDie } from "./auction/priceCap";
import { auctionDurationError } from "./auction/duration";
import {
  applyLastMinuteExtend,
  itemIsDue,
  isPinkLotQuality,
  plannedLotEndIso,
  PINK_EXTRA_MS,
  laterIso,
  parseEndMs,
  resolveItemEndMs,
} from "./auction/itemClock";
import { sanitizeAuctionItemImage } from "./auction/itemImage";
import {
  INTERNAL_ACCOUNT_NAMES,
  isInternalAccountName,
} from "./members/internalAccounts";
import { invalidateLiteRoomCache } from "./auction/roomCache";
import {
  isNearName,
  pairOcrNamesToMembers,
} from "./auction/nameMatch";
import {
  CURRENT_ROSTER_NAMES,
  ROSTER_REPLACE_META_KEY,
} from "./members/currentRoster";
import { auctionTaxFundAmount } from "./balance";
import {
  parseFundAmount,
  parseFundDeposit,
  parseFundNote,
  parseFundTransferredAt,
  sumFundEntries,
} from "./fund";
import {
  DEFAULT_LEADERBOARD_THRESHOLD_PERCENT,
  normalizeLeaderboardThresholdPercent,
  percentToRatio,
} from "./leaderboard/threshold";
import {
  emptyProfessionThresholds,
  meetsProfessionPowerLine,
  parseProfessionThresholds,
  professionThresholdsComplete,
  type ProfessionThresholds,
} from "./leaderboard/powerGate";

const dataDir = path.join(process.cwd(), "data");
const dbPath = path.join(dataDir, "guild.db");

let db: Database.Database | null = null;

export function ensureDb(): Database.Database {
  if (db) return db;

  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  // WAL + NORMAL keeps a screenshot write from fsync-stalling every poll.
  db.pragma("synchronous = NORMAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL DEFAULT 'normal',
      status TEXT NOT NULL DEFAULT 'active',
      password_hash TEXT,
      boss_timer_admin INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      exited_at TEXT
    );

    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS auction_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      default_start_time TEXT NOT NULL DEFAULT '15:00',
      duration_minutes INTEGER NOT NULL DEFAULT 30,
      bid_extension_seconds INTEGER NOT NULL DEFAULT 20,
      sound_enabled_default INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS auction_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      status TEXT NOT NULL DEFAULT 'draft',
      scheduled_start TEXT,
      started_at TEXT,
      ends_at TEXT,
      duration_minutes INTEGER NOT NULL DEFAULT 30,
      tax_rate REAL NOT NULL DEFAULT 0.05,
      current_item_id INTEGER,
      note TEXT,
      dividends_calculated INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS auction_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      quality TEXT NOT NULL DEFAULT 'green',
      start_price REAL NOT NULL DEFAULT 5,
      bid_increment REAL NOT NULL DEFAULT 5,
      image_data TEXT,
      has_image INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      current_price REAL NOT NULL DEFAULT 5,
      winner_member_id INTEGER,
      sold_price REAL,
      activated_at TEXT,
      closed_at TEXT,
      FOREIGN KEY(session_id) REFERENCES auction_sessions(id)
    );

    CREATE TABLE IF NOT EXISTS auction_item_dividends (
      item_id INTEGER NOT NULL,
      member_id INTEGER NOT NULL,
      PRIMARY KEY (item_id, member_id),
      FOREIGN KEY(item_id) REFERENCES auction_items(id),
      FOREIGN KEY(member_id) REFERENCES members(id)
    );

    CREATE TABLE IF NOT EXISTS auction_bids (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL,
      item_id INTEGER NOT NULL,
      member_id INTEGER NOT NULL,
      amount REAL NOT NULL,
      is_anonymous INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS auction_item_votes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id INTEGER NOT NULL,
      voter_member_id INTEGER NOT NULL,
      candidate_member_id INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(item_id, voter_member_id)
    );

    CREATE TABLE IF NOT EXISTS auction_item_rolls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id INTEGER NOT NULL,
      member_id INTEGER NOT NULL,
      points INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(item_id, member_id),
      UNIQUE(item_id, points)
    );

    CREATE TABLE IF NOT EXISTS auction_price_cap_rolls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id INTEGER NOT NULL,
      member_id INTEGER NOT NULL,
      points INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(item_id, member_id)
    );

    CREATE TABLE IF NOT EXISTS auction_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS auction_dividend_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL,
      member_id INTEGER,
      member_name TEXT NOT NULL,
      amount REAL NOT NULL DEFAULT 0,
      is_temporary INTEGER NOT NULL DEFAULT 0,
      note TEXT
    );

    CREATE TABLE IF NOT EXISTS auction_item_dividend_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL,
      item_id INTEGER NOT NULL,
      member_id INTEGER,
      member_name TEXT NOT NULL,
      sold_price REAL NOT NULL DEFAULT 0,
      tax_rate REAL NOT NULL DEFAULT 0.05,
      tax_amount REAL NOT NULL DEFAULT 0,
      pool_amount REAL NOT NULL DEFAULT 0,
      share_amount REAL NOT NULL DEFAULT 0,
      is_temporary INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_auction_items_session
      ON auction_items(session_id, sort_order, id);
    CREATE INDEX IF NOT EXISTS idx_auction_item_dividends_item
      ON auction_item_dividends(item_id, member_id);
    CREATE INDEX IF NOT EXISTS idx_auction_bids_session_item
      ON auction_bids(session_id, item_id, id);
    CREATE INDEX IF NOT EXISTS idx_auction_item_votes_item
      ON auction_item_votes(item_id);
    CREATE INDEX IF NOT EXISTS idx_auction_item_rolls_item
      ON auction_item_rolls(item_id);
    CREATE INDEX IF NOT EXISTS idx_auction_events_session
      ON auction_events(session_id, id);

    CREATE TABLE IF NOT EXISTS auction_item_sale_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id INTEGER,
      session_id INTEGER NOT NULL,
      item_name TEXT NOT NULL,
      item_name_key TEXT NOT NULL,
      quality TEXT,
      sold_price REAL NOT NULL,
      winner_member_id INTEGER,
      winner_name TEXT,
      sold_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_sale_history_name_key
      ON auction_item_sale_history(item_name_key);

    CREATE TABLE IF NOT EXISTS auction_item_catalog (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      name_key TEXT NOT NULL UNIQUE,
      quality TEXT NOT NULL DEFAULT 'green',
      last_start_price REAL NOT NULL DEFAULT 5,
      last_bid_increment REAL NOT NULL DEFAULT 5,
      last_bid_min REAL,
      last_bid_max REAL,
      last_sold_price REAL,
      use_count INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_item_catalog_updated
      ON auction_item_catalog(updated_at DESC, use_count DESC);

    CREATE TABLE IF NOT EXISTS leaderboard_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      member_id INTEGER NOT NULL UNIQUE,
      member_name TEXT NOT NULL,
      combat_power INTEGER NOT NULL,
      ocr_name TEXT NOT NULL,
      image_data TEXT,
      has_image INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY(member_id) REFERENCES members(id)
    );

    CREATE TABLE IF NOT EXISTS leaderboard_spot_checks (
      member_id INTEGER PRIMARY KEY,
      status TEXT NOT NULL,
      passed_on TEXT,
      selected_at TEXT NOT NULL,
      FOREIGN KEY(member_id) REFERENCES members(id)
    );

    CREATE TABLE IF NOT EXISTS bosses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      color TEXT NOT NULL DEFAULT '#c084fc',
      spawn_rate INTEGER NOT NULL DEFAULT 50,
      interval_hours REAL NOT NULL DEFAULT 6,
      miss_grace_minutes INTEGER NOT NULL DEFAULT 10,
      last_kill_at TEXT,
      next_spawn_at TEXT,
      drops_note TEXT,
      drops_image TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS boss_vote_rounds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      boss_id INTEGER NOT NULL,
      vote_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      started_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      resolved_at TEXT,
      source TEXT NOT NULL DEFAULT 'vote',
      admin_name TEXT,
      FOREIGN KEY(boss_id) REFERENCES bosses(id)
    );

    CREATE TABLE IF NOT EXISTS boss_votes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      round_id INTEGER NOT NULL,
      boss_id INTEGER NOT NULL,
      vote_type TEXT NOT NULL,
      member_id INTEGER NOT NULL,
      member_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(round_id, member_id),
      FOREIGN KEY(round_id) REFERENCES boss_vote_rounds(id),
      FOREIGN KEY(boss_id) REFERENCES bosses(id)
    );

    CREATE TABLE IF NOT EXISTS boss_chat (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      member_id INTEGER,
      member_name TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS boss_presence (
      member_id INTEGER PRIMARY KEY,
      member_name TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );
  `);

  seedIfEmpty(db);
  return db;
}

function seedIfEmpty(database: Database.Database) {
  // Members are managed only via admin — do not auto-seed roster names.

  database.exec(`
    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guild_fund_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      amount INTEGER NOT NULL,
      transferred_at TEXT NOT NULL,
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      deleted_at TEXT,
      delete_note TEXT,
      deleted_by TEXT,
      kind TEXT NOT NULL DEFAULT 'in',
      purpose TEXT
    );
  `);

  ensureColumn(database, "guild_fund_entries", "deleted_at", "TEXT");
  ensureColumn(database, "guild_fund_entries", "delete_note", "TEXT");
  ensureColumn(database, "guild_fund_entries", "deleted_by", "TEXT");
  ensureColumn(
    database,
    "guild_fund_entries",
    "kind",
    "TEXT NOT NULL DEFAULT 'in'",
  );
  ensureColumn(database, "guild_fund_entries", "purpose", "TEXT");
  ensureColumn(database, "guild_fund_entries", "source_key", "TEXT");
  database.exec(`
    CREATE TABLE IF NOT EXISTS member_balance_settlements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      member_id INTEGER NOT NULL,
      amount REAL NOT NULL,
      settled_at TEXT NOT NULL DEFAULT (datetime('now')),
      admin_name TEXT
    );

    CREATE TABLE IF NOT EXISTS member_balance_settled_sessions (
      member_id INTEGER NOT NULL,
      session_id INTEGER NOT NULL,
      settlement_id INTEGER NOT NULL,
      amount REAL NOT NULL,
      PRIMARY KEY (member_id, session_id)
    );

    CREATE TABLE IF NOT EXISTS member_balance_excluded_sessions (
      session_id INTEGER PRIMARY KEY
    );

    CREATE TABLE IF NOT EXISTS auction_balance_pay_excluded (
      session_id INTEGER PRIMARY KEY
    );

    CREATE TABLE IF NOT EXISTS auction_winner_payments (
      session_id INTEGER NOT NULL,
      winner_key TEXT NOT NULL,
      paid INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (session_id, winner_key)
    );

    CREATE TABLE IF NOT EXISTS auction_dividend_power_state (
      session_id INTEGER PRIMARY KEY,
      locked INTEGER NOT NULL DEFAULT 0,
      ineligible_ids TEXT NOT NULL DEFAULT '[]',
      refreshed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS member_balance_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      member_id INTEGER NOT NULL,
      dividend_session_id INTEGER NOT NULL,
      auction_session_id INTEGER NOT NULL,
      item_id INTEGER NOT NULL,
      amount REAL NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_member_balance_payments_member
      ON member_balance_payments(member_id, dividend_session_id);
    CREATE INDEX IF NOT EXISTS idx_member_balance_payments_item
      ON member_balance_payments(item_id);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_guild_fund_source_active
      ON guild_fund_entries(source_key)
      WHERE source_key IS NOT NULL AND deleted_at IS NULL;
  `);

  migrateGuildFundLedgerOnce(database);
  wipeRosterAndAuctionsOnce(database);
  prodGoLiveCleanupOnce(database);
  excludePastAuctionBalancesOnce(database);
  excludeExistingAuctionsFromBalancePayOnce(database);

  const adminCount = database
    .prepare("SELECT COUNT(*) as count FROM admins")
    .get() as { count: number };

  if (adminCount.count === 0) {
    const username = process.env.ADMIN_USERNAME || "admin";
    const password = process.env.ADMIN_PASSWORD || "Feisha2026";
    const hash = bcrypt.hashSync(password, 10);
    database
      .prepare("INSERT INTO admins (username, password_hash) VALUES (?, ?)")
      .run(username, hash);
  } else if (adminCount.count > 1) {
    // Keep a single admin account (lowest id).
    const keep = database
      .prepare("SELECT id FROM admins ORDER BY id ASC LIMIT 1")
      .get() as { id: number };
    database.prepare("DELETE FROM admins WHERE id != ?").run(keep.id);
  }

  const settings = database
    .prepare("SELECT id FROM auction_settings WHERE id = 1")
    .get();
  if (!settings) {
    database
      .prepare(
        `INSERT INTO auction_settings (id, default_start_time, duration_minutes, bid_extension_seconds, sound_enabled_default)
         VALUES (1, '15:00', 30, 20, 1)`,
      )
      .run();
  }

  ensureColumn(
    database,
    "auction_sessions",
    "tax_rate",
    "REAL NOT NULL DEFAULT 0.05",
  );

  ensureColumn(
    database,
    "members",
    "status",
    "TEXT NOT NULL DEFAULT 'active'",
  );
  ensureColumn(database, "members", "exited_at", "TEXT");
  ensureColumn(database, "members", "balance_note", "TEXT");
  ensureColumn(database, "members", "balance_note_account", "TEXT");
  ensureColumn(
    database,
    "members",
    "boss_timer_admin",
    "INTEGER NOT NULL DEFAULT 0",
  );
  ensureColumn(database, "members", "last_login_ip", "TEXT");
  ensureColumn(database, "members", "last_login_at", "TEXT");
  replaceGuildRosterOnce(database);
  ensureInternalAccounts(database);

  ensureColumn(database, "bosses", "drops_image", "TEXT");
  ensureColumn(
    database,
    "bosses",
    "miss_grace_minutes",
    "INTEGER NOT NULL DEFAULT 10",
  );
  migrateBossMissGraceOnce(database);
  ensureColumn(
    database,
    "boss_vote_rounds",
    "source",
    "TEXT NOT NULL DEFAULT 'vote'",
  );
  ensureColumn(database, "boss_vote_rounds", "admin_name", "TEXT");
  ensureColumn(database, "auction_items", "bid_min", "REAL");
  ensureColumn(database, "auction_items", "bid_max", "REAL");
  ensureColumn(database, "auction_items", "price_cap", "REAL");
  ensureColumn(database, "auction_items", "vote_ends_at", "TEXT");
  ensureColumn(database, "auction_items", "roll_ends_at", "TEXT");
  ensureColumn(database, "auction_items", "ends_at", "TEXT");
  ensureColumn(database, "auction_items", "balance_applied", "REAL");
  ensureColumn(
    database,
    "auction_items",
    "handed_out",
    "INTEGER NOT NULL DEFAULT 0",
  );
  ensureColumn(database, "auction_items", "alliance", "TEXT");
  ensureColumn(
    database,
    "auction_items",
    "has_image",
    "INTEGER NOT NULL DEFAULT 0",
  );
  database.exec(
    `CREATE INDEX IF NOT EXISTS idx_auction_items_has_image
      ON auction_items(has_image, id)`,
  );
  ensureColumn(
    database,
    "leaderboard_entries",
    "has_image",
    "INTEGER NOT NULL DEFAULT 0",
  );
  ensureColumn(database, "leaderboard_entries", "profession", "TEXT");

  const bossCount = database
    .prepare("SELECT COUNT(*) as count FROM bosses")
    .get() as { count: number };
  if (bossCount.count === 0) {
    const insertBoss = database.prepare(
      `INSERT INTO bosses (name, color, spawn_rate, interval_hours, sort_order, drops_note)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    const defaults = [
      ["魔图拉", "#c084fc", 50, 6, 0, "可查询掉落物"],
      ["潘柴特", "#f472b6", 100, 12, 1, "可查询掉落物"],
      ["坦佛斯特", "#fb7185", 50, 6, 2, "可查询掉落物"],
    ] as const;
    for (const row of defaults) {
      insertBoss.run(...row);
    }
  }

  backfillSaleHistory(database);
  backfillItemCatalog(database);
  migrateLegacyPinkToSpecialOnce(database);
  migrateHasImageFlagsOnce(database);
  // Legacy: wipe leftover total-table temporary rows (feature removed).
  database
    .prepare(`DELETE FROM auction_dividend_entries WHERE is_temporary = 1`)
    .run();
  reopenWorldTreeBranchRollOnce(database);
}

/**
 * The live 世界树树枝 lot was closed by the short price-cap timer.
 * The session itself is still running. Put only that lot back on its own
 * auction clock, and undo only that lot's sale and balance spend.
 * A roll of 100 is a real win and stays sold. Other lots are left alone.
 */
export function reopenWorldTreeBranchRollOnce(database: Database.Database) {
  const key = "reopen_world_tree_branch_roll_v2";
  const done = database
    .prepare(`SELECT value FROM app_meta WHERE key = ?`)
    .get(key) as { value: string } | undefined;
  if (done) return;

  const rows = database
    .prepare(
      `SELECT i.id, i.session_id, i.status, i.ends_at, i.roll_ends_at,
              s.ends_at as session_ends_at
       FROM auction_items i
       JOIN auction_sessions s ON s.id = i.session_id
       WHERE trim(i.name) = '世界树树枝'
         AND i.price_cap IS NOT NULL
         AND COALESCE(i.quality, '') != 'special_pink'
         AND s.status = 'live'`,
    )
    .all() as Array<{
    id: number;
    session_id: number;
    status: string;
    ends_at: string | null;
    roll_ends_at: string | null;
    session_ends_at: string | null;
  }>;

  const now = Date.now();
  const tx = database.transaction(() => {
    for (const row of rows) {
      const endMs = resolveItemEndMs(row.ends_at, row.session_ends_at);
      if (endMs == null || endMs <= now) continue;
      const hundred = database
        .prepare(
          `SELECT 1 as ok FROM auction_price_cap_rolls
           WHERE item_id = ? AND points = 100 LIMIT 1`,
        )
        .get(row.id) as { ok: number } | undefined;
      if (hundred) continue;

      const auctionEnd = new Date(endMs).toISOString();
      if (row.status === "rolling") {
        const rollMs = parseEndMs(row.roll_ends_at);
        if (rollMs != null && rollMs + 1000 < endMs) {
          database
            .prepare(
              `UPDATE auction_items SET roll_ends_at = ? WHERE id = ? AND status = 'rolling'`,
            )
            .run(auctionEnd, row.id);
          database
            .prepare(
              `INSERT INTO auction_events (session_id, kind, message) VALUES (?, 'item', ?)`,
            )
            .run(
              row.session_id,
              "世界树树枝的限价掷点改回跟这件的拍卖时间走，不会提前结束。",
            );
        }
        continue;
      }

      if (row.status !== "sold" && row.status !== "unsold") continue;

      database
        .prepare(`DELETE FROM member_balance_payments WHERE item_id = ?`)
        .run(row.id);
      database
        .prepare(`DELETE FROM auction_item_sale_history WHERE item_id = ?`)
        .run(row.id);
      database
        .prepare(`DELETE FROM auction_item_dividend_lines WHERE item_id = ?`)
        .run(row.id);
      database
        .prepare(
          `UPDATE auction_items
           SET status = 'rolling',
               winner_member_id = NULL,
               sold_price = NULL,
               closed_at = NULL,
               balance_applied = NULL,
               current_price = price_cap,
               roll_ends_at = ?
           WHERE id = ?`,
        )
        .run(auctionEnd, row.id);

      const nameKey = normalizeItemNameKey("世界树树枝");
      const latest = database
        .prepare(
          `SELECT sold_price FROM auction_item_sale_history
           WHERE item_name_key = ?
           ORDER BY sold_at DESC, id DESC LIMIT 1`,
        )
        .get(nameKey) as { sold_price: number } | undefined;
      database
        .prepare(
          `UPDATE auction_item_catalog SET last_sold_price = ? WHERE name_key = ?`,
        )
        .run(latest?.sold_price ?? null, nameKey);

      database
        .prepare(
          `INSERT INTO auction_events (session_id, kind, message) VALUES (?, 'item', ?)`,
        )
        .run(
          row.session_id,
          "世界树树枝已重新打开。限价掷点跟这件的拍卖时间走，最后一分钟有新掷点再加 60 秒。",
        );
    }

    database
      .prepare(
        `INSERT INTO app_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, new Date().toISOString());
  });
  tx();
}

function ensureColumn(
  database: Database.Database,
  table: string,
  column: string,
  definition: string,
) {
  const cols = database.prepare(`PRAGMA table_info(${table})`).all() as Array<{
    name: string;
  }>;
  if (cols.some((c) => c.name === column)) return;
  database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

/** Old `pink` rows used the vote/limit rules; those are now `special_pink`. */
function migrateLegacyPinkToSpecialOnce(database: Database.Database) {
  const done = database
    .prepare(`SELECT value FROM app_meta WHERE key = ?`)
    .get("migrate_pink_to_special_pink_v1") as { value: string } | undefined;
  if (done) return;
  database.exec(`
    UPDATE auction_items SET quality = 'special_pink' WHERE quality = 'pink';
    UPDATE auction_item_sale_history SET quality = 'special_pink' WHERE quality = 'pink';
  `);
  database
    .prepare(
      `INSERT INTO app_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    )
    .run("migrate_pink_to_special_pink_v1", new Date().toISOString());
}

/** Existing bosses start at 10 minutes. Three named bosses keep a longer wait. */
function migrateBossMissGraceOnce(database: Database.Database) {
  const done = database
    .prepare(`SELECT value FROM app_meta WHERE key = ?`)
    .get("migrate_boss_miss_grace_v1") as { value: string } | undefined;
  if (done) return;
  database
    .prepare(
      `UPDATE bosses SET miss_grace_minutes = 30 WHERE name IN ('猛龙兽', '核心基座')`,
    )
    .run();
  database
    .prepare(
      `UPDATE bosses SET miss_grace_minutes = 90 WHERE name = '奥尔芬'`,
    )
    .run();
  database
    .prepare(
      `INSERT INTO app_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    )
    .run("migrate_boss_miss_grace_v1", new Date().toISOString());
}

function migrateHasImageFlagsOnce(database: Database.Database) {
  const done = database
    .prepare(`SELECT value FROM app_meta WHERE key = ?`)
    .get("migrate_has_image_flags_v1") as { value: string } | undefined;
  if (done) return;
  database.exec(`
    UPDATE auction_items SET has_image = 1
      WHERE image_data IS NOT NULL AND length(image_data) > 32;
    UPDATE leaderboard_entries SET has_image = 1
      WHERE image_data IS NOT NULL AND length(image_data) > 32;
  `);
  database
    .prepare(
      `INSERT INTO app_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    )
    .run("migrate_has_image_flags_v1", new Date().toISOString());
}

/** One-shot: clear all members + auction data; keep admin + bosses. */
function wipeRosterAndAuctionsOnce(database: Database.Database) {
  const done = database
    .prepare(`SELECT value FROM app_meta WHERE key = ?`)
    .get("wipe_roster_auctions_v1") as { value: string } | undefined;
  if (done) return;

  const wipe = database.transaction(() => {
    database.pragma("foreign_keys = OFF");
    database.exec(`
      DELETE FROM auction_item_dividends;
      DELETE FROM auction_item_dividend_lines;
      DELETE FROM auction_dividend_entries;
      DELETE FROM auction_bids;
      DELETE FROM auction_events;
      DELETE FROM auction_item_sale_history;
      DELETE FROM auction_items;
      DELETE FROM auction_sessions;
      DELETE FROM leaderboard_entries;
      DELETE FROM boss_votes;
      DELETE FROM boss_vote_rounds;
      DELETE FROM boss_presence;
      DELETE FROM boss_chat;
      DELETE FROM auction_item_rolls;
      DELETE FROM auction_price_cap_rolls;
      DELETE FROM auction_item_votes;
      DELETE FROM members;
    `);
    database.pragma("foreign_keys = ON");

    // Keep a single admin row if any exist
    const admins = database
      .prepare(`SELECT id FROM admins ORDER BY id ASC`)
      .all() as Array<{ id: number }>;
    if (admins.length > 1) {
      database
        .prepare(`DELETE FROM admins WHERE id != ?`)
        .run(admins[0].id);
    }

    database
      .prepare(
        `INSERT INTO app_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run("wipe_roster_auctions_v1", new Date().toISOString());
  });

  wipe();
  console.info(
    "[db] wiped members + auction data (kept admins + bosses)",
  );
}

/**
 * One-shot before formal go-live:
 * - delete test members 测试1～测试6
 * - clear all auction history
 * - reset admin password
 * Bosses are kept.
 */
function prodGoLiveCleanupOnce(database: Database.Database) {
  const done = database
    .prepare(`SELECT value FROM app_meta WHERE key = ?`)
    .get("prod_golive_cleanup_v1") as { value: string } | undefined;
  if (done) return;

  // Fixed go-live password (also update server .env ADMIN_PASSWORD to match)
  const adminPassword = "Feisha2026";
  const adminUsername = process.env.ADMIN_USERNAME?.trim() || "admin";
  const adminHash = bcrypt.hashSync(adminPassword, 10);

  const run = database.transaction(() => {
    database.pragma("foreign_keys = OFF");

    // Clear all auction-related records
    database.exec(`
      DELETE FROM auction_item_dividends;
      DELETE FROM auction_item_dividend_lines;
      DELETE FROM auction_dividend_entries;
      DELETE FROM auction_item_rolls;
      DELETE FROM auction_price_cap_rolls;
      DELETE FROM auction_item_votes;
      DELETE FROM auction_bids;
      DELETE FROM auction_events;
      DELETE FROM auction_item_sale_history;
      DELETE FROM auction_items;
      DELETE FROM auction_sessions;
    `);

    // Hard-delete 测试1～测试6 and their live refs
    const testMembers = database
      .prepare(
        `SELECT id FROM members
         WHERE name IN ('测试1','测试2','测试3','测试4','测试5','测试6')
            OR name GLOB '测试[1-6]'`,
      )
      .all() as Array<{ id: number }>;

    for (const { id } of testMembers) {
      database
        .prepare(`DELETE FROM auction_item_dividends WHERE member_id = ?`)
        .run(id);
      database
        .prepare(`DELETE FROM leaderboard_entries WHERE member_id = ?`)
        .run(id);
      database.prepare(`DELETE FROM boss_votes WHERE member_id = ?`).run(id);
      database.prepare(`DELETE FROM boss_presence WHERE member_id = ?`).run(id);
      database
        .prepare(`UPDATE boss_chat SET member_id = NULL WHERE member_id = ?`)
        .run(id);
      database.prepare(`DELETE FROM members WHERE id = ?`).run(id);
    }

    database.pragma("foreign_keys = ON");

    // Ensure single admin with new password
    const admins = database
      .prepare(`SELECT id FROM admins ORDER BY id ASC`)
      .all() as Array<{ id: number }>;
    if (admins.length === 0) {
      database
        .prepare(
          `INSERT INTO admins (username, password_hash) VALUES (?, ?)`,
        )
        .run(adminUsername, adminHash);
    } else {
      const keepId = admins[0].id;
      if (admins.length > 1) {
        database.prepare(`DELETE FROM admins WHERE id != ?`).run(keepId);
      }
      database
        .prepare(
          `UPDATE admins SET username = ?, password_hash = ? WHERE id = ?`,
        )
        .run(adminUsername, adminHash, keepId);
    }

    database
      .prepare(
        `INSERT INTO app_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run("prod_golive_cleanup_v1", new Date().toISOString());
  });

  run();
  console.info(
    "[db] prod go-live: removed 测试1-6, cleared auctions, reset admin password",
  );
}

/** Balances and fund tax start after this deploy. Existing auctions stay out. */
function excludePastAuctionBalancesOnce(database: Database.Database) {
  const done = database
    .prepare(`SELECT value FROM app_meta WHERE key = ?`)
    .get("balance_epoch_v1") as { value: string } | undefined;
  if (done) return;

  database
    .prepare(
      `INSERT OR IGNORE INTO member_balance_excluded_sessions (session_id)
       SELECT id FROM auction_sessions
       WHERE status = 'ended'
       UNION
       SELECT DISTINCT session_id FROM auction_item_dividend_lines`,
    )
    .run();
  database
    .prepare(`INSERT INTO app_meta (key, value) VALUES (?, ?)`)
    .run("balance_epoch_v1", new Date().toISOString());
}

/** Auctions that already existed keep a plain 合计应付. New ones spend balance. */
function excludeExistingAuctionsFromBalancePayOnce(database: Database.Database) {
  const done = database
    .prepare(`SELECT value FROM app_meta WHERE key = ?`)
    .get("balance_pay_epoch_v1") as { value: string } | undefined;
  if (done) return;

  database
    .prepare(
      `INSERT OR IGNORE INTO auction_balance_pay_excluded (session_id)
       SELECT id FROM auction_sessions`,
    )
    .run();
  database
    .prepare(`INSERT INTO app_meta (key, value) VALUES (?, ?)`)
    .run("balance_pay_epoch_v1", new Date().toISOString());
}

function sessionExcludedFromBalance(sessionId: number): boolean {
  const row = ensureDb()
    .prepare(
      `SELECT 1 as ok FROM member_balance_excluded_sessions WHERE session_id = ?`,
    )
    .get(sessionId) as { ok: number } | undefined;
  return Boolean(row);
}

/**
 * One-shot roster swap. Names already on the new list keep their account.
 * Everyone else is 清退 (history stays, login and leaderboard go).
 * Missing names are created with no password.
 */
function replaceGuildRosterOnce(database: Database.Database) {
  const done = database
    .prepare(`SELECT value FROM app_meta WHERE key = ?`)
    .get(ROSTER_REPLACE_META_KEY) as { value: string } | undefined;
  if (done) return;

  const keep = new Set<string>(CURRENT_ROSTER_NAMES);
  const run = database.transaction(() => {
    const active = database
      .prepare(
        `SELECT id, name FROM members
         WHERE COALESCE(status, 'active') != 'exited'`,
      )
      .all() as Array<{ id: number; name: string }>;

    for (const row of active) {
      if (keep.has(row.name)) continue;
      database
        .prepare(
          `UPDATE members
           SET status = 'exited',
               exited_at = COALESCE(exited_at, datetime('now')),
               password_hash = NULL
           WHERE id = ?`,
        )
        .run(row.id);
      database
        .prepare(`DELETE FROM leaderboard_entries WHERE member_id = ?`)
        .run(row.id);
      database
        .prepare(`DELETE FROM boss_presence WHERE member_id = ?`)
        .run(row.id);
    }

    const byName = database.prepare(
      `SELECT id, status FROM members WHERE name = ?`,
    );
    const insert = database.prepare(
      `INSERT INTO members (name, role, status, password_hash)
       VALUES (?, 'normal', 'active', NULL)`,
    );
    const restore = database.prepare(
      `UPDATE members
       SET status = 'active', exited_at = NULL
       WHERE id = ?`,
    );

    for (const name of CURRENT_ROSTER_NAMES) {
      const existing = byName.get(name) as
        | { id: number; status: string | null }
        | undefined;
      if (!existing) {
        insert.run(name);
        continue;
      }
      if (existing.status === "exited") restore.run(existing.id);
    }

    database
      .prepare(
        `INSERT INTO app_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(ROSTER_REPLACE_META_KEY, new Date().toISOString());
  });

  run();
  console.info(
    `[db] roster replace: ${CURRENT_ROSTER_NAMES.length} current names`,
  );
}

/** Keep the three internal accounts present and active. */
function ensureInternalAccounts(database: Database.Database) {
  const byName = database.prepare(
    `SELECT id, status FROM members WHERE name = ?`,
  );
  const insert = database.prepare(
    `INSERT INTO members (name, role, status, password_hash)
     VALUES (?, 'normal', 'active', NULL)`,
  );
  const restore = database.prepare(
    `UPDATE members
     SET status = 'active', exited_at = NULL
     WHERE id = ?`,
  );
  for (const name of INTERNAL_ACCOUNT_NAMES) {
    const existing = byName.get(name) as
      | { id: number; status: string | null }
      | undefined;
    if (!existing) {
      insert.run(name);
      continue;
    }
    if (existing.status === "exited") restore.run(existing.id);
  }
}

/** Test hook: run the roster swap again on the open database. */
export function reapplyCurrentRoster() {
  const database = ensureDb();
  database
    .prepare(`DELETE FROM app_meta WHERE key = ?`)
    .run(ROSTER_REPLACE_META_KEY);
  replaceGuildRosterOnce(database);
  ensureInternalAccounts(database);
}

/** Normalize item names so「祝福的生命之石」matches across spaces / case. */
export function normalizeItemNameKey(name: string) {
  return name.replace(/\s+/g, "").trim().toLowerCase();
}

function backfillSaleHistory(database: Database.Database) {
  const missing = database
    .prepare(
      `SELECT i.id, i.session_id, i.name, i.quality, i.sold_price, i.winner_member_id, i.closed_at,
              m.name as winner_name
       FROM auction_items i
       LEFT JOIN members m ON m.id = i.winner_member_id
       WHERE i.status = 'sold'
         AND i.sold_price IS NOT NULL
         AND i.sold_price > 0
         AND NOT EXISTS (
           SELECT 1 FROM auction_item_sale_history h WHERE h.item_id = i.id
         )`,
    )
    .all() as Array<{
    id: number;
    session_id: number;
    name: string;
    quality: string;
    sold_price: number;
    winner_member_id: number | null;
    closed_at: string | null;
    winner_name: string | null;
  }>;

  if (!missing.length) return;

  const insert = database.prepare(
    `INSERT INTO auction_item_sale_history
     (item_id, session_id, item_name, item_name_key, quality, sold_price, winner_member_id, winner_name, sold_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const tx = database.transaction(() => {
    for (const row of missing) {
      insert.run(
        row.id,
        row.session_id,
        row.name,
        normalizeItemNameKey(row.name),
        row.quality,
        row.sold_price,
        row.winner_member_id,
        row.winner_name,
        row.closed_at || nowIso(),
      );
    }
  });
  tx();
}

type CatalogRow = {
  name: string;
  quality: string;
  last_start_price: number;
  last_bid_increment: number;
  last_bid_min: number | null;
  last_bid_max: number | null;
  last_sold_price: number | null;
  use_count: number;
};

function latestImageItemIdByNameKey(database: Database.Database) {
  const rows = database
    .prepare(
      `SELECT id, name FROM auction_items
       WHERE has_image = 1
       ORDER BY id DESC`,
    )
    .all() as Array<{ id: number; name: string }>;
  const map = new Map<string, number>();
  for (const row of rows) {
    const key = normalizeItemNameKey(row.name);
    if (!key || map.has(key)) continue;
    map.set(key, row.id);
  }
  return map;
}

function toCatalogEntry(
  row: CatalogRow,
  imageIds: Map<string, number>,
): ItemCatalogEntry {
  return {
    name: row.name,
    quality: row.quality as ItemQuality,
    lastStartPrice: row.last_start_price,
    lastBidIncrement: row.last_bid_increment,
    lastBidMin: row.last_bid_min ?? null,
    lastBidMax: row.last_bid_max ?? null,
    lastSoldPrice: row.last_sold_price ?? null,
    useCount: row.use_count,
    imageItemId: imageIds.get(normalizeItemNameKey(row.name)) ?? null,
  };
}

export function upsertItemCatalog(input: {
  name: string;
  quality: ItemQuality;
  startPrice: number;
  bidIncrement: number;
  bidMin?: number | null;
  bidMax?: number | null;
  soldPrice?: number | null;
}): void {
  const name = input.name.trim();
  const key = normalizeItemNameKey(name);
  if (!key) return;
  ensureDb()
    .prepare(
      `INSERT INTO auction_item_catalog
       (name, name_key, quality, last_start_price, last_bid_increment, last_bid_min, last_bid_max, last_sold_price, use_count, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, datetime('now'))
       ON CONFLICT(name_key) DO UPDATE SET
         name = excluded.name,
         quality = excluded.quality,
         last_start_price = excluded.last_start_price,
         last_bid_increment = excluded.last_bid_increment,
         last_bid_min = excluded.last_bid_min,
         last_bid_max = excluded.last_bid_max,
         last_sold_price = COALESCE(excluded.last_sold_price, auction_item_catalog.last_sold_price),
         use_count = auction_item_catalog.use_count + 1,
         updated_at = excluded.updated_at`,
    )
    .run(
      name,
      key,
      input.quality,
      input.startPrice,
      input.bidIncrement,
      input.bidMin ?? null,
      input.bidMax ?? null,
      input.soldPrice ?? null,
    );
}

export function searchItemCatalog(query: string, limit = 20): ItemCatalogEntry[] {
  const cap = Math.min(40, Math.max(1, limit));
  const database = ensureDb();
  const imageIds = latestImageItemIdByNameKey(database);
  const q = query.trim();
  if (!q) {
    const rows = database
      .prepare(
        `SELECT name, quality, last_start_price, last_bid_increment, last_bid_min, last_bid_max, last_sold_price, use_count
         FROM auction_item_catalog
         ORDER BY updated_at DESC, use_count DESC, id DESC
         LIMIT ?`,
      )
      .all(cap) as CatalogRow[];
    return rows.map((row) => toCatalogEntry(row, imageIds));
  }
  const key = normalizeItemNameKey(q);
  const like = `%${q.replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`;
  const keyLike = `%${key.replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`;
  const rows = database
    .prepare(
      `SELECT name, quality, last_start_price, last_bid_increment, last_bid_min, last_bid_max, last_sold_price, use_count
       FROM auction_item_catalog
       WHERE name LIKE ? ESCAPE '\\' OR name_key LIKE ? ESCAPE '\\'
       ORDER BY
         CASE
           WHEN name_key = ? THEN 0
           WHEN name_key LIKE ? ESCAPE '\\' THEN 1
           ELSE 2
         END,
         use_count DESC,
         updated_at DESC
       LIMIT ?`,
    )
    .all(like, keyLike, key, `${key}%`, cap) as CatalogRow[];
  return rows.map((row) => toCatalogEntry(row, imageIds));
}

function backfillItemCatalog(database: Database.Database) {
  const done = database
    .prepare(`SELECT value FROM app_meta WHERE key = ?`)
    .get("backfill_item_catalog_v1") as { value: string } | undefined;
  if (done) return;
  const rows = database
    .prepare(
      `SELECT name, quality, start_price, bid_increment, bid_min, bid_max, sold_price
       FROM auction_items
       ORDER BY id ASC`,
    )
    .all() as Array<{
    name: string;
    quality: ItemQuality;
    start_price: number;
    bid_increment: number;
    bid_min: number | null;
    bid_max: number | null;
    sold_price: number | null;
  }>;
  const upsert = database.prepare(
    `INSERT INTO auction_item_catalog
     (name, name_key, quality, last_start_price, last_bid_increment, last_bid_min, last_bid_max, last_sold_price, use_count, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, datetime('now'))
     ON CONFLICT(name_key) DO UPDATE SET
       name = excluded.name,
       quality = excluded.quality,
       last_start_price = excluded.last_start_price,
       last_bid_increment = excluded.last_bid_increment,
       last_bid_min = excluded.last_bid_min,
       last_bid_max = excluded.last_bid_max,
       last_sold_price = COALESCE(excluded.last_sold_price, auction_item_catalog.last_sold_price),
       use_count = auction_item_catalog.use_count + 1,
       updated_at = excluded.updated_at`,
  );
  const tx = database.transaction(() => {
    for (const row of rows) {
      const name = String(row.name || "").trim();
      const key = normalizeItemNameKey(name);
      if (!key) continue;
      upsert.run(
        name,
        key,
        row.quality || "green",
        row.start_price,
        row.bid_increment,
        row.bid_min,
        row.bid_max,
        row.sold_price,
      );
    }
  });
  tx();
  database
    .prepare(
      `INSERT INTO app_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    )
    .run("backfill_item_catalog_v1", new Date().toISOString());
}

function toMember(row: MemberRow): Member {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    status: row.status === "exited" ? "exited" : "active",
    hasPassword: Boolean(row.password_hash),
    bossTimerAdmin: Number(row.boss_timer_admin) === 1,
    createdAt: row.created_at,
    exitedAt: row.exited_at ?? null,
  };
}

const MEMBER_SELECT =
  "SELECT id, name, role, COALESCE(status, 'active') as status, password_hash, COALESCE(boss_timer_admin, 0) as boss_timer_admin, last_login_ip, created_at, exited_at FROM members";

export function listMembers(options?: {
  includeExited?: boolean;
}): Member[] {
  const includeExited = options?.includeExited === true;
  const rows = ensureDb()
    .prepare(
      includeExited
        ? `${MEMBER_SELECT} ORDER BY CASE WHEN COALESCE(status, 'active') = 'exited' THEN 1 ELSE 0 END, id ASC`
        : `${MEMBER_SELECT} WHERE COALESCE(status, 'active') = 'active' ORDER BY id ASC`,
    )
    .all() as MemberRow[];
  return rows.map(toMember);
}

/** Admin list with the last login IP and anyone else who used that IP. */
export function listAdminMembers(): AdminMember[] {
  const rows = ensureDb()
    .prepare(
      `${MEMBER_SELECT} ORDER BY CASE WHEN COALESCE(status, 'active') = 'exited' THEN 1 ELSE 0 END, id ASC`,
    )
    .all() as MemberRow[];
  const members = rows.map((row) => ({
    ...toMember(row),
    loginIp: row.last_login_ip?.trim() || null,
    sameLoginNames: [] as string[],
  }));
  for (const member of members) {
    member.sameLoginNames = sameLoginIpNames(members, member.id);
  }
  return members;
}

export function recordMemberLoginIp(id: number, ip: string): void {
  const value = ip.trim();
  if (!id || !value) return;
  ensureDb()
    .prepare(
      `UPDATE members
       SET last_login_ip = ?, last_login_at = datetime('now')
       WHERE id = ? AND COALESCE(status, 'active') = 'active'`,
    )
    .run(value, id);
}

export function getMemberById(id: number): MemberRow | null {
  const row = ensureDb()
    .prepare(`${MEMBER_SELECT} WHERE id = ?`)
    .get(id) as MemberRow | undefined;
  if (!row) return null;
  return {
    ...row,
    status: row.status === "exited" ? "exited" : "active",
  };
}

export function getMemberByName(name: string): MemberRow | null {
  const row = ensureDb()
    .prepare(`${MEMBER_SELECT} WHERE name = ?`)
    .get(name.trim()) as MemberRow | undefined;
  if (!row) return null;
  return {
    ...row,
    status: row.status === "exited" ? "exited" : "active",
  };
}

export const MAX_MEMBER_NAME_LENGTH = 24;

export function createMember(name: string, role: MemberRole = "normal"): Member {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("empty_name");
  if (trimmed.length > MAX_MEMBER_NAME_LENGTH) throw new Error("name_too_long");
  const result = ensureDb()
    .prepare(
      "INSERT INTO members (name, role, status) VALUES (?, ?, 'active')",
    )
    .run(trimmed, role);
  const row = getMemberById(Number(result.lastInsertRowid));
  if (!row) throw new Error("Create member failed");
  return toMember(row);
}

export function updateMember(
  id: number,
  data: { name?: string; role?: MemberRole },
): Member | null {
  const current = getMemberById(id);
  if (!current) return null;

  if (data.name != null) {
    const renamed = renameMember(id, data.name);
    if (!renamed) return null;
  }

  if (data.role && data.role !== getMemberById(id)?.role) {
    ensureDb()
      .prepare("UPDATE members SET role = ? WHERE id = ?")
      .run(data.role, id);
  }

  const row = getMemberById(id);
  return row ? toMember(row) : null;
}

/**
 * Rename a registered member and keep denormalized display names in sync
 * (leaderboard, dividends, sale history, BOSS chat/votes/presence).
 */
export function renameMember(id: number, nextName: string): Member | null {
  const name = nextName.trim();
  if (!name) throw new Error("empty_name");
  if (name.length > MAX_MEMBER_NAME_LENGTH) throw new Error("name_too_long");

  const current = getMemberById(id);
  if (!current) return null;
  if (isInternalAccountName(current.name)) {
    throw new Error("internal_account");
  }
  if (current.name === name) return toMember(current);

  const clash = getMemberByName(name);
  if (clash && clash.id !== id) throw new Error("name_taken");

  const database = ensureDb();
  const tx = database.transaction(() => {
    database
      .prepare("UPDATE members SET name = ? WHERE id = ?")
      .run(name, id);
    database
      .prepare("UPDATE leaderboard_entries SET member_name = ? WHERE member_id = ?")
      .run(name, id);
    database
      .prepare(
        "UPDATE auction_dividend_entries SET member_name = ? WHERE member_id = ?",
      )
      .run(name, id);
    database
      .prepare(
        "UPDATE auction_item_dividend_lines SET member_name = ? WHERE member_id = ?",
      )
      .run(name, id);
    database
      .prepare(
        "UPDATE auction_item_sale_history SET winner_name = ? WHERE winner_member_id = ?",
      )
      .run(name, id);
    database
      .prepare("UPDATE boss_votes SET member_name = ? WHERE member_id = ?")
      .run(name, id);
    database
      .prepare("UPDATE boss_chat SET member_name = ? WHERE member_id = ?")
      .run(name, id);
    database
      .prepare("UPDATE boss_presence SET member_name = ? WHERE member_id = ?")
      .run(name, id);
  });
  tx();

  const row = getMemberById(id);
  return row ? toMember(row) : null;
}

/** 清退：只保留历史记录，去掉账号与实时数据。 */
export function markMemberExited(id: number): boolean {
  const database = ensureDb();
  const existing = database
    .prepare(
      `SELECT id, name FROM members
       WHERE id = ? AND COALESCE(status, 'active') != 'exited'`,
    )
    .get(id) as { id: number; name: string } | undefined;
  if (!existing) return false;
  if (isInternalAccountName(existing.name)) {
    throw new Error("内部账号不能清退");
  }

  const tx = database.transaction(() => {
    database
      .prepare(
        `UPDATE members
         SET status = 'exited',
             exited_at = COALESCE(exited_at, datetime('now')),
             password_hash = NULL
         WHERE id = ?`,
      )
      .run(id);

    // Live / account state only — auction bids, dividends, sale history stay
    database
      .prepare("DELETE FROM leaderboard_entries WHERE member_id = ?")
      .run(id);
    database.prepare("DELETE FROM boss_presence WHERE member_id = ?").run(id);
  });
  tx();
  return true;
}

/** Only an active member with this flag may mark a boss killed or missed. */
export function memberCanMarkBoss(id: number): boolean {
  const row = getMemberById(id);
  return Boolean(
    row && row.status !== "exited" && Number(row.boss_timer_admin) === 1,
  );
}

export function setMemberBossTimerAdmin(
  id: number,
  enabled: boolean,
): Member | null {
  const current = getMemberById(id);
  if (!current || current.status === "exited") return null;
  ensureDb()
    .prepare("UPDATE members SET boss_timer_admin = ? WHERE id = ?")
    .run(enabled ? 1 : 0, id);
  const row = getMemberById(id);
  return row ? toMember(row) : null;
}

export function restoreMember(id: number): boolean {
  const result = ensureDb()
    .prepare(
      `UPDATE members
       SET status = 'active', exited_at = NULL
       WHERE id = ? AND status = 'exited'`,
    )
    .run(id);
  return result.changes > 0;
}

/** Soft-delete alias used by admin DELETE API. */
export function deleteMember(id: number): boolean {
  return markMemberExited(id);
}

export function resetMemberPassword(id: number): boolean {
  const result = ensureDb()
    .prepare("UPDATE members SET password_hash = NULL WHERE id = ?")
    .run(id);
  return result.changes > 0;
}

export function setMemberPassword(id: number, password: string): void {
  const hash = bcrypt.hashSync(password, 10);
  ensureDb()
    .prepare("UPDATE members SET password_hash = ? WHERE id = ?")
    .run(hash, id);
}

/** Atomically set password only if still unset. Returns true if claimed. */
export function claimMemberPassword(id: number, password: string): boolean {
  const hash = bcrypt.hashSync(password, 10);
  const result = ensureDb()
    .prepare(
      "UPDATE members SET password_hash = ? WHERE id = ? AND password_hash IS NULL",
    )
    .run(hash, id);
  return result.changes > 0;
}

export function verifyMemberPassword(id: number, password: string): boolean {
  const member = getMemberById(id);
  if (!member?.password_hash) return false;
  return bcrypt.compareSync(password, member.password_hash);
}

export function verifyAdmin(
  username: string,
  password: string,
): { id: number; username: string } | null {
  const row = ensureDb()
    .prepare("SELECT id, username, password_hash FROM admins WHERE username = ?")
    .get(username) as
    | { id: number; username: string; password_hash: string }
    | undefined;

  if (!row) return null;
  if (!bcrypt.compareSync(password, row.password_hash)) return null;
  return { id: row.id, username: row.username };
}

export function setAdminPassword(password: string, username = "admin"): boolean {
  const hash = bcrypt.hashSync(password, 10);
  const result = ensureDb()
    .prepare(`UPDATE admins SET password_hash = ? WHERE username = ?`)
    .run(hash, username);
  if (result.changes > 0) return true;
  ensureDb()
    .prepare(`INSERT INTO admins (username, password_hash) VALUES (?, ?)`)
    .run(username, hash);
  return true;
}

/* -------------------- Auction -------------------- */

type SessionRow = {
  id: number;
  status: AuctionSessionStatus;
  scheduled_start: string | null;
  started_at: string | null;
  ends_at: string | null;
  duration_minutes: number;
  tax_rate: number | null;
  current_item_id: number | null;
  note: string | null;
  dividends_calculated: number;
  created_at: string;
};

type ItemRow = {
  id: number;
  session_id: number;
  name: string;
  quality: ItemQuality;
  start_price: number;
  bid_increment: number;
  image_data: string | null;
  sort_order: number;
  status: AuctionItemStatus;
  current_price: number;
  winner_member_id: number | null;
  sold_price: number | null;
  activated_at: string | null;
  ends_at: string | null;
  closed_at: string | null;
  bid_min: number | null;
  bid_max: number | null;
  price_cap: number | null;
  vote_ends_at: string | null;
  roll_ends_at: string | null;
  balance_applied?: number | null;
  handed_out?: number;
  alliance?: string | null;
  has_image?: number;
  winner_name?: string | null;
};

const ITEM_COLUMNS = `auction_items.id, auction_items.session_id, auction_items.name,
  auction_items.quality, auction_items.start_price, auction_items.bid_increment,
  auction_items.sort_order, auction_items.status, auction_items.current_price,
  auction_items.winner_member_id, auction_items.sold_price,
  auction_items.activated_at, auction_items.ends_at, auction_items.closed_at, auction_items.bid_min,
  auction_items.bid_max, auction_items.price_cap, auction_items.vote_ends_at, auction_items.roll_ends_at,
  auction_items.balance_applied, auction_items.handed_out, auction_items.alliance, auction_items.has_image`;

function toSession(row: SessionRow): AuctionSession {
  return {
    id: row.id,
    status: row.status,
    scheduledStart: row.scheduled_start,
    startedAt: row.started_at,
    endsAt: row.ends_at,
    durationMinutes: row.duration_minutes,
    taxRate: normalizeAuctionTaxRate(
      row.tax_rate,
      DEFAULT_AUCTION_TAX_RATE,
    ),
    currentItemId: row.current_item_id,
    note: row.note,
    createdAt: row.created_at,
  };
}

function getItemDividendIds(itemId: number): number[] {
  const rows = ensureDb()
    .prepare("SELECT member_id FROM auction_item_dividends WHERE item_id = ?")
    .all(itemId) as Array<{ member_id: number }>;
  return rows.map((r) => r.member_id);
}

function toItem(
  row: ItemRow,
  opts?: {
    includeImages?: boolean;
    includeDividends?: boolean;
    dividendRoster?: { ids: number[]; names: string[] };
    winnerName?: string | null;
  },
): AuctionItem {
  const includeImages = opts?.includeImages === true;
  const includeDividends = opts?.includeDividends !== false;
  const dividendMemberIds = includeDividends
    ? (opts?.dividendRoster?.ids ?? getItemDividendIds(row.id))
    : [];
  const dividendMemberNames = includeDividends
    ? (opts?.dividendRoster?.names ??
      (dividendMemberIds
        .map((id) => getMemberById(id)?.name)
        .filter(Boolean) as string[]))
    : [];

  let winnerName: string | null =
    opts?.winnerName !== undefined
      ? (opts.winnerName ?? null)
      : (row.winner_name ?? null);
  if (winnerName == null && row.winner_member_id) {
    winnerName = getMemberById(row.winner_member_id)?.name ?? null;
  }

  return {
    id: row.id,
    sessionId: row.session_id,
    name: row.name,
    alliance: normalizeAlliance(row.alliance),
    quality: row.quality,
    startPrice: row.start_price,
    bidIncrement: row.bid_increment,
    imageData: includeImages ? row.image_data : null,
    hasImage: Boolean(row.has_image),
    sortOrder: row.sort_order,
    status: row.status,
    currentPrice: row.current_price,
    winnerMemberId: row.winner_member_id,
    winnerName,
    soldPrice: row.sold_price,
    balanceApplied:
      row.balance_applied == null ? null : roundMoney(Number(row.balance_applied)),
    handedOut: Number(row.handed_out) === 1,
    activatedAt: row.activated_at,
    endsAt: row.ends_at ?? null,
    closedAt: row.closed_at,
    bidMin: row.bid_min ?? null,
    bidMax: row.bid_max ?? null,
    priceCap: row.price_cap ?? null,
    voteEndsAt: row.vote_ends_at ?? null,
    rollEndsAt: row.roll_ends_at ?? null,
    dividendMemberIds,
    dividendMemberNames,
    leadingBidderId: null,
    leadingBidderName: null,
  };
}

export function getAuctionSettings(): AuctionSettings {
  const row = ensureDb()
    .prepare(
      `SELECT id, default_start_time, duration_minutes, bid_extension_seconds,
              sound_enabled_default
       FROM auction_settings WHERE id = 1`,
    )
    .get() as {
    id: number;
    default_start_time: string;
    duration_minutes: number;
    bid_extension_seconds: number;
    sound_enabled_default: number;
  };

  return {
    id: row.id,
    defaultStartTime: row.default_start_time,
    durationMinutes: row.duration_minutes,
    bidExtensionSeconds: row.bid_extension_seconds,
    soundEnabledDefault: Boolean(row.sound_enabled_default),
  };
}

export function updateAuctionSettings(data: {
  defaultStartTime?: string;
  durationMinutes?: number;
  bidExtensionSeconds?: number;
}): AuctionSettings {
  const current = getAuctionSettings();
  if (data.durationMinutes != null) {
    const durationError = auctionDurationError(data.durationMinutes);
    if (durationError) throw new Error(durationError);
  }
  ensureDb()
    .prepare(
      `UPDATE auction_settings
       SET default_start_time = ?, duration_minutes = ?, bid_extension_seconds = ?
       WHERE id = 1`,
    )
    .run(
      data.defaultStartTime ?? current.defaultStartTime,
      data.durationMinutes ?? current.durationMinutes,
      data.bidExtensionSeconds ?? current.bidExtensionSeconds,
    );
  return getAuctionSettings();
}

export function getLatestSession(): AuctionSession | null {
  const row = ensureDb()
    .prepare(
      `SELECT * FROM auction_sessions ORDER BY id DESC LIMIT 1`,
    )
    .get() as SessionRow | undefined;
  return row ? toSession(row) : null;
}

export function getSessionById(id: number): AuctionSession | null {
  const row = ensureDb()
    .prepare(`SELECT * FROM auction_sessions WHERE id = ?`)
    .get(id) as SessionRow | undefined;
  return row ? toSession(row) : null;
}

export function listSessions(): AuctionSession[] {
  const rows = ensureDb()
    .prepare(`SELECT * FROM auction_sessions ORDER BY id DESC`)
    .all() as SessionRow[];
  return rows.map(toSession);
}

export function listSessionSummaries(): AuctionSessionSummary[] {
  const rows = ensureDb()
    .prepare(
      `SELECT s.*,
        (SELECT COUNT(*) FROM auction_items i WHERE i.session_id = s.id) AS item_count
       FROM auction_sessions s
       ORDER BY
         CASE s.status
           WHEN 'live' THEN 0
           WHEN 'scheduled' THEN 1
           WHEN 'draft' THEN 2
           ELSE 3
         END,
         COALESCE(s.scheduled_start, s.created_at) DESC,
         s.id DESC`,
    )
    .all() as Array<SessionRow & { item_count: number }>;
  return rows.map((row) => ({
    ...toSession(row),
    itemCount: Number(row.item_count) || 0,
  }));
}

/** Prefer live session, else nearest upcoming scheduled/draft, else latest. */
export function getPublicAuctionSession(): AuctionSession | null {
  const database = ensureDb();
  const live = database
    .prepare(
      `SELECT * FROM auction_sessions WHERE status = 'live' ORDER BY id DESC LIMIT 1`,
    )
    .get() as SessionRow | undefined;
  if (live) return maybeAutoProgress(live.id) ?? toSession(live);

  const upcoming = database
    .prepare(
      `SELECT * FROM auction_sessions
       WHERE status IN ('scheduled', 'draft')
       ORDER BY
         CASE WHEN scheduled_start IS NULL THEN 1 ELSE 0 END,
         scheduled_start ASC,
         id ASC
       LIMIT 1`,
    )
    .get() as SessionRow | undefined;
  if (upcoming) return maybeAutoProgress(upcoming.id) ?? toSession(upcoming);

  return getLatestSession();
}

export function isDividendsCalculated(sessionId: number): boolean {
  const row = ensureDb()
    .prepare(
      `SELECT dividends_calculated FROM auction_sessions WHERE id = ?`,
    )
    .get(sessionId) as { dividends_calculated: number } | undefined;
  return Boolean(row?.dividends_calculated);
}

export function createDraftSession(input?: {
  scheduledStart?: string | null;
  durationMinutes?: number;
  taxRate?: number;
  note?: string;
}): AuctionSession {
  const settings = getAuctionSettings();
  const duration = input?.durationMinutes ?? settings.durationMinutes;
  const durationError = auctionDurationError(duration);
  if (durationError) throw new Error(durationError);
  const taxRate = normalizeAuctionTaxRate(
    input?.taxRate,
    DEFAULT_AUCTION_TAX_RATE,
  );
  let status: AuctionSessionStatus = "draft";
  if (input?.scheduledStart) {
    const startMs = new Date(input.scheduledStart).getTime();
    if (Number.isFinite(startMs) && startMs > Date.now() + 5000) {
      status = "scheduled";
    }
  }
  const result = ensureDb()
    .prepare(
      `INSERT INTO auction_sessions
       (status, scheduled_start, duration_minutes, tax_rate, note)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(
      status,
      input?.scheduledStart ?? null,
      duration,
      taxRate,
      input?.note ?? null,
    );
  return getSessionById(Number(result.lastInsertRowid))!;
}

export function getOrCreateEditableSession(): AuctionSession {
  const latest = getLatestSession();
  if (latest && (latest.status === "draft" || latest.status === "scheduled")) {
    return latest;
  }
  if (latest && latest.status === "live") {
    return latest;
  }
  return createDraftSession();
}

export function updateSessionSchedule(
  sessionId: number,
  data: {
    scheduledStart: string | null;
    durationMinutes?: number;
    taxRate?: number;
    note?: string;
  },
): AuctionSession | null {
  const session = getSessionById(sessionId);
  if (!session || session.status === "live" || session.status === "ended") {
    return null;
  }
  const duration = data.durationMinutes ?? session.durationMinutes;
  const durationError = auctionDurationError(duration);
  if (durationError) throw new Error(durationError);

  let status: AuctionSessionStatus = "draft";
  if (data.scheduledStart) {
    const startMs = new Date(data.scheduledStart).getTime();
    // Only mark scheduled when start time is still in the future
    status =
      Number.isFinite(startMs) && startMs > Date.now() + 5000
        ? "scheduled"
        : "draft";
  }

  ensureDb()
    .prepare(
      `UPDATE auction_sessions
       SET scheduled_start = ?, duration_minutes = ?, tax_rate = ?, note = ?, status = ?
       WHERE id = ?`,
    )
    .run(
      data.scheduledStart,
      duration,
      normalizeAuctionTaxRate(data.taxRate, session.taxRate),
      data.note ?? session.note,
      status,
      sessionId,
    );
  return getSessionById(sessionId);
}

export function updateSessionTaxRate(
  sessionId: number,
  taxRate: number,
): AuctionSession {
  const session = getSessionById(sessionId);
  if (!session) throw new Error("场次不存在");
  const normalized = normalizeAuctionTaxRate(taxRate, session.taxRate);
  ensureDb()
    .prepare(`UPDATE auction_sessions SET tax_rate = ? WHERE id = ?`)
    .run(normalized, sessionId);
  return getSessionById(sessionId)!;
}

/** Delete a not-started session and all related records. Irreversible. */
export function deleteAuctionSession(sessionId: number): boolean {
  const session = getSessionById(sessionId);
  if (!session) return false;
  if (session.status === "live" || session.status === "ended") return false;

  const database = ensureDb();
  const tx = database.transaction(() => {
    const itemIds = (
      database
        .prepare(`SELECT id FROM auction_items WHERE session_id = ?`)
        .all(sessionId) as Array<{ id: number }>
    ).map((r) => r.id);

    for (const itemId of itemIds) {
      database
        .prepare(`DELETE FROM auction_item_dividends WHERE item_id = ?`)
        .run(itemId);
      database.prepare(`DELETE FROM auction_item_votes WHERE item_id = ?`).run(itemId);
      database.prepare(`DELETE FROM auction_item_rolls WHERE item_id = ?`).run(itemId);
      database
        .prepare(`DELETE FROM auction_price_cap_rolls WHERE item_id = ?`)
        .run(itemId);
    }
    database.prepare(`DELETE FROM auction_bids WHERE session_id = ?`).run(sessionId);
    database.prepare(`DELETE FROM auction_events WHERE session_id = ?`).run(sessionId);
    database
      .prepare(`DELETE FROM auction_dividend_entries WHERE session_id = ?`)
      .run(sessionId);
    database.prepare(`DELETE FROM auction_items WHERE session_id = ?`).run(sessionId);
    database.prepare(`DELETE FROM auction_sessions WHERE id = ?`).run(sessionId);
  });
  tx();
  return true;
}

function copyAuctionItemImage(fromId: number, toId: number) {
  const row = ensureDb()
    .prepare(`SELECT image_data, has_image FROM auction_items WHERE id = ?`)
    .get(fromId) as
    | { image_data: string | null; has_image: number | null }
    | undefined;
  if (!row) return;
  if (row.image_data && row.image_data.length > 32) {
    writeAuctionItemImageFileSync(toId, row.image_data);
    return;
  }
  if (!row.has_image) return;
  const src = auctionItemImagePath(fromId);
  if (!fs.existsSync(src)) return;
  const dest = auctionItemImagePath(toId);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  markAuctionItemImage(toId);
}

/**
 * Open a new session from a finished one. The source session, its sales,
 * and its dividend report stay as history. Copied lots start pending.
 */
export function reauctionSession(input: {
  sourceSessionId: number;
  itemIds: number[];
  scheduledStart: string;
  durationMinutes?: number;
}): { session: AuctionSession; itemCount: number } {
  const source = getSessionById(input.sourceSessionId);
  if (!source) throw new Error("场次不存在");
  if (source.status !== "ended") throw new Error("只能重拍已完成的场次");

  const startMs = new Date(input.scheduledStart).getTime();
  if (!Number.isFinite(startMs)) throw new Error("请设置开始时间");

  const duration = input.durationMinutes ?? source.durationMinutes;
  const durationError = auctionDurationError(duration);
  if (durationError) throw new Error(durationError);

  const wanted = [
    ...new Set(input.itemIds.map(Number).filter((id) => id > 0)),
  ];
  if (wanted.length === 0) throw new Error("请选择要重拍的拍品");

  const sourceItems = listItems(source.id, {
    includeImages: false,
    includeDividends: true,
  });
  const byId = new Map(sourceItems.map((item) => [item.id, item]));
  const picked = wanted.map((id) => byId.get(id));
  if (picked.some((item) => !item)) {
    throw new Error("所选拍品不属于该场次");
  }
  const lots = picked.filter((item): item is AuctionItem => Boolean(item));
  lots.sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);

  const session = createDraftSession({
    scheduledStart: input.scheduledStart,
    durationMinutes: duration,
    taxRate: source.taxRate,
    note: `重拍自场次 #${source.id}`,
  });

  for (const item of lots) {
    const created = createAuctionItem({
      sessionId: session.id,
      name: item.name,
      quality: item.quality,
      startPrice: item.startPrice,
      bidIncrement: item.bidIncrement,
      dividendMemberIds: item.dividendMemberIds,
      bidMin: item.bidMin,
      bidMax: item.bidMax,
      priceCap: item.priceCap,
      alliance: item.alliance ?? "one",
    });
    copyAuctionItemImage(item.id, created.id);
  }

  return {
    session: getSessionById(session.id)!,
    itemCount: lots.length,
  };
}

export function listItems(
  sessionId: number,
  opts?: { includeImages?: boolean; includeDividends?: boolean },
): AuctionItem[] {
  const database = ensureDb();
  const includeImages = opts?.includeImages === true;
  const rows = database
    .prepare(
      includeImages
        ? `SELECT ${ITEM_COLUMNS}, auction_items.image_data, m.name AS winner_name
           FROM auction_items
           LEFT JOIN members m ON m.id = auction_items.winner_member_id
           WHERE auction_items.session_id = ?
           ORDER BY auction_items.sort_order ASC, auction_items.id ASC`
        : `SELECT ${ITEM_COLUMNS}, m.name AS winner_name
           FROM auction_items
           LEFT JOIN members m ON m.id = auction_items.winner_member_id
           WHERE auction_items.session_id = ?
           ORDER BY auction_items.sort_order ASC, auction_items.id ASC`,
    )
    .all(sessionId) as ItemRow[];

  const rosters = new Map<number, { ids: number[]; names: string[] }>();
  if (opts?.includeDividends !== false && rows.length > 0) {
    const rosterRows = database
      .prepare(
        `SELECT d.item_id, d.member_id, m.name AS member_name
         FROM auction_item_dividends d
         INNER JOIN auction_items i ON i.id = d.item_id
         LEFT JOIN members m ON m.id = d.member_id
         WHERE i.session_id = ?
         ORDER BY d.item_id ASC, d.rowid ASC`,
      )
      .all(sessionId) as Array<{
      item_id: number;
      member_id: number;
      member_name: string | null;
    }>;
    for (const rosterRow of rosterRows) {
      const roster = rosters.get(rosterRow.item_id) ?? { ids: [], names: [] };
      roster.ids.push(rosterRow.member_id);
      if (rosterRow.member_name) roster.names.push(rosterRow.member_name);
      rosters.set(rosterRow.item_id, roster);
    }
  }

  return rows.map((row) =>
    toItem(row, {
      ...opts,
      includeImages,
      winnerName: row.winner_name ?? null,
      dividendRoster:
        opts?.includeDividends === false
          ? undefined
          : (rosters.get(row.id) ?? { ids: [], names: [] }),
    }),
  );
}

export function listItemImages(
  sessionId: number,
): Array<{ id: number; imageData: string | null }> {
  const rows = ensureDb()
    .prepare(
      `SELECT id, image_data, has_image FROM auction_items
       WHERE session_id = ?
       ORDER BY sort_order ASC, id ASC`,
    )
    .all(sessionId) as Array<{
    id: number;
    image_data: string | null;
    has_image: number | null;
  }>;
  return rows.map((row) => ({
    id: row.id,
    imageData: resolveAuctionItemImage(row.id, row.image_data, row.has_image),
  }));
}

/** Latest high bidder per item in a session (by max bid id = current price). */
export function mapLeadingBidders(sessionId: number): Map<
  number,
  { memberId: number; memberName: string; amount: number }
> {
  const rows = ensureDb()
    .prepare(
      `SELECT b.item_id, b.member_id, m.name as member_name, b.amount
       FROM auction_bids b
       JOIN members m ON m.id = b.member_id
       INNER JOIN (
         SELECT item_id, MAX(id) as max_id
         FROM auction_bids
         WHERE session_id = ?
         GROUP BY item_id
       ) t ON b.id = t.max_id`,
    )
    .all(sessionId) as Array<{
    item_id: number;
    member_id: number;
    member_name: string;
    amount: number;
  }>;

  const map = new Map<
    number,
    { memberId: number; memberName: string; amount: number }
  >();
  for (const row of rows) {
    map.set(row.item_id, {
      memberId: row.member_id,
      memberName: row.member_name,
      amount: row.amount,
    });
  }
  return map;
}

export function recordItemSale(input: {
  itemId: number;
  sessionId: number;
  itemName: string;
  quality: ItemQuality;
  soldPrice: number;
  winnerMemberId: number | null;
  winnerName: string | null;
  soldAt?: string;
}) {
  const key = normalizeItemNameKey(input.itemName);
  if (!key || !(input.soldPrice > 0)) return;

  const existing = ensureDb()
    .prepare(`SELECT id FROM auction_item_sale_history WHERE item_id = ?`)
    .get(input.itemId) as { id: number } | undefined;
  if (existing) return;

  ensureDb()
    .prepare(
      `INSERT INTO auction_item_sale_history
       (item_id, session_id, item_name, item_name_key, quality, sold_price, winner_member_id, winner_name, sold_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.itemId,
      input.sessionId,
      input.itemName.trim(),
      key,
      input.quality,
      input.soldPrice,
      input.winnerMemberId,
      input.winnerName,
      input.soldAt || nowIso(),
    );
  ensureDb()
    .prepare(
      `UPDATE auction_item_catalog
       SET last_sold_price = ?, updated_at = datetime('now')
       WHERE name_key = ?`,
    )
    .run(input.soldPrice, key);
}

function toPriceStats(
  name: string,
  row: { count: number; high: number | null; low: number | null; avg: number | null },
): ItemPriceStats | null {
  if (!row.count || row.high == null || row.low == null || row.avg == null) {
    return null;
  }
  return {
    name,
    count: row.count,
    high: Math.round(row.high * 100) / 100,
    low: Math.round(row.low * 100) / 100,
    avg: Math.round(row.avg * 100) / 100,
  };
}

export function getItemPriceStats(name: string): ItemPriceStats | null {
  const key = normalizeItemNameKey(name);
  if (!key) return null;
  const row = ensureDb()
    .prepare(
      `SELECT COUNT(*) as count,
              MAX(sold_price) as high,
              MIN(sold_price) as low,
              AVG(sold_price) as avg
       FROM auction_item_sale_history
       WHERE item_name_key = ?`,
    )
    .get(key) as {
    count: number;
    high: number | null;
    low: number | null;
    avg: number | null;
  };
  return toPriceStats(name.trim() || key, row);
}

/** Batch lookup price stats keyed by normalized item name. */
export function mapPriceStatsByNames(
  names: string[],
): Map<string, ItemPriceStats> {
  const keys = [
    ...new Set(
      names.map(normalizeItemNameKey).filter((k) => k.length > 0),
    ),
  ];
  const map = new Map<string, ItemPriceStats>();
  if (!keys.length) return map;

  const placeholders = keys.map(() => "?").join(",");
  const rows = ensureDb()
    .prepare(
      `SELECT item_name_key,
              MIN(item_name) as sample_name,
              COUNT(*) as count,
              MAX(sold_price) as high,
              MIN(sold_price) as low,
              AVG(sold_price) as avg
       FROM auction_item_sale_history
       WHERE item_name_key IN (${placeholders})
       GROUP BY item_name_key`,
    )
    .all(...keys) as Array<{
    item_name_key: string;
    sample_name: string;
    count: number;
    high: number | null;
    low: number | null;
    avg: number | null;
  }>;

  for (const row of rows) {
    const stats = toPriceStats(row.sample_name, row);
    if (stats) map.set(row.item_name_key, stats);
  }
  return map;
}

export function listItemSaleHistory(
  name: string,
  limit = 20,
): Array<{
  id: number;
  sessionId: number;
  itemName: string;
  soldPrice: number;
  winnerName: string | null;
  soldAt: string;
}> {
  const key = normalizeItemNameKey(name);
  if (!key) return [];
  const rows = ensureDb()
    .prepare(
      `SELECT id, session_id, item_name, sold_price, winner_name, sold_at
       FROM auction_item_sale_history
       WHERE item_name_key = ?
       ORDER BY sold_at DESC, id DESC
       LIMIT ?`,
    )
    .all(key, limit) as Array<{
    id: number;
    session_id: number;
    item_name: string;
    sold_price: number;
    winner_name: string | null;
    sold_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    sessionId: r.session_id,
    itemName: r.item_name,
    soldPrice: r.sold_price,
    winnerName: r.winner_name,
    soldAt: r.sold_at,
  }));
}

export function getItemById(
  id: number,
  opts?: { includeImages?: boolean },
): AuctionItem | null {
  const includeImages = opts?.includeImages === true;
  const row = ensureDb()
    .prepare(
      includeImages
        ? `SELECT ${ITEM_COLUMNS}, auction_items.image_data, m.name AS winner_name
           FROM auction_items
           LEFT JOIN members m ON m.id = auction_items.winner_member_id
           WHERE auction_items.id = ?`
        : `SELECT ${ITEM_COLUMNS}, m.name AS winner_name
           FROM auction_items
           LEFT JOIN members m ON m.id = auction_items.winner_member_id
           WHERE auction_items.id = ?`,
    )
    .get(id) as ItemRow | undefined;
  return row
    ? toItem(row, { includeImages, winnerName: row.winner_name ?? null })
    : null;
}

/** Winner keys already marked paid for one ended session. */
export function listPaidWinnerKeys(sessionId: number): string[] {
  const rows = ensureDb()
    .prepare(
      `SELECT winner_key FROM auction_winner_payments
       WHERE session_id = ? AND paid = 1`,
    )
    .all(sessionId) as Array<{ winner_key: string }>;
  return rows.map((row) => row.winner_key);
}

/** Record whether one winner has paid the amount due for a session. */
export function setWinnerPaid(
  sessionId: number,
  winnerKey: string,
  paid: boolean,
): string[] | null {
  const session = getSessionById(sessionId);
  if (!session || session.status !== "ended") return null;
  const key = winnerKey.trim();
  if (!key) return null;
  const sold = listItems(sessionId, {
    includeImages: false,
    includeDividends: false,
  }).filter((item) => item.status === "sold" && Number(item.soldPrice) > 0);
  const known = sold.some((item) => {
    const itemKey =
      item.winnerMemberId != null && item.winnerMemberId > 0
        ? `id:${item.winnerMemberId}`
        : `name:${item.winnerName?.trim() || "unknown"}`;
    return itemKey === key;
  });
  if (!known) return null;
  ensureDb()
    .prepare(
      `INSERT INTO auction_winner_payments (session_id, winner_key, paid, updated_at)
       VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(session_id, winner_key)
       DO UPDATE SET paid = excluded.paid, updated_at = datetime('now')`,
    )
    .run(sessionId, key, paid ? 1 : 0);
  return listPaidWinnerKeys(sessionId);
}

/** Toggle whether a sold lot has been handed to its winner. */
export function setItemHandedOut(
  itemId: number,
  handedOut: boolean,
): AuctionItem | null {
  const current = getItemById(itemId);
  if (!current || current.status !== "sold") return null;
  ensureDb()
    .prepare(`UPDATE auction_items SET handed_out = ? WHERE id = ?`)
    .run(handedOut ? 1 : 0, itemId);
  return getItemById(itemId);
}

function auctionItemImagePath(itemId: number) {
  return path.join(dataDir, "item-images", `${itemId}.txt`);
}

function resolveAuctionItemImage(
  itemId: number,
  imageData: string | null | undefined,
  hasImage: number | null | undefined,
): string | null {
  if (imageData && imageData.length > 32) return imageData;
  if (!hasImage) return null;
  try {
    const text = fs.readFileSync(auctionItemImagePath(itemId), "utf8");
    return text.length > 32 ? text : null;
  } catch {
    return null;
  }
}

export function getItemImageData(itemId: number): string | null {
  const row = ensureDb()
    .prepare(
      `SELECT image_data, has_image FROM auction_items WHERE id = ?`,
    )
    .get(itemId) as
    | { image_data: string | null; has_image: number | null }
    | undefined;
  if (!row) return null;
  return resolveAuctionItemImage(itemId, row.image_data, row.has_image);
}

export async function readAuctionItemImage(
  itemId: number,
): Promise<string | null> {
  const row = ensureDb()
    .prepare(
      `SELECT image_data, has_image FROM auction_items WHERE id = ?`,
    )
    .get(itemId) as
    | { image_data: string | null; has_image: number | null }
    | undefined;
  if (!row) return null;
  if (row.image_data && row.image_data.length > 32) return row.image_data;
  if (!row.has_image) return null;
  try {
    const text = await fs.promises.readFile(auctionItemImagePath(itemId), "utf8");
    return text.length > 32 ? text : null;
  } catch {
    return null;
  }
}

function markAuctionItemImage(itemId: number) {
  ensureDb()
    .prepare(
      `UPDATE auction_items SET image_data = NULL, has_image = 1 WHERE id = ?`,
    )
    .run(itemId);
}

function writeAuctionItemImageFileSync(itemId: number, dataUrl: string) {
  const dest = auctionItemImagePath(itemId);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.tmp`;
  fs.writeFileSync(tmp, dataUrl);
  fs.renameSync(tmp, dest);
  markAuctionItemImage(itemId);
}

/** Disk write stays off the SQLite lock so live auction polls keep moving. */
export async function writeAuctionItemImageFile(itemId: number, dataUrl: string) {
  const dest = auctionItemImagePath(itemId);
  await fs.promises.mkdir(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.${process.pid}.tmp`;
  await fs.promises.writeFile(tmp, dataUrl);
  await fs.promises.rename(tmp, dest);
  markAuctionItemImage(itemId);
}

function removeAuctionItemImageFile(itemId: number) {
  fs.rmSync(auctionItemImagePath(itemId), { force: true });
}

/** Attach a screenshot after the lot exists so create is never blocked by the blob. */
export function setAuctionItemImage(
  itemId: number,
  imageData: string | null,
): AuctionItem | null {
  const existing = getItemById(itemId, { includeImages: false });
  if (!existing) return null;
  const sanitized = sanitizeAuctionItemImage(imageData);
  if (!sanitized) return null;
  writeAuctionItemImageFileSync(itemId, sanitized);
  return getItemById(itemId, { includeImages: false })!;
}

function normalizePriceCap(
  priceCap: number | null | undefined,
  startPrice: number,
): number | null {
  if (priceCap == null) return null;
  const cap = Math.round(Number(priceCap) * 100) / 100;
  if (!Number.isFinite(cap) || !(cap > 0)) {
    throw new Error("限价必须大于 0");
  }
  if (cap + 1e-9 < startPrice) {
    throw new Error("限价不能低于起拍价");
  }
  return cap;
}

export function createAuctionItem(input: {
  sessionId: number;
  name: string;
  quality: ItemQuality;
  startPrice: number;
  bidIncrement: number;
  imageData?: string | null;
  dividendMemberIds: number[];
  bidMin?: number | null;
  bidMax?: number | null;
  priceCap?: number | null;
  alliance?: AuctionAlliance | null;
}): AuctionItem {
  const database = ensureDb();
  const maxOrder = database
    .prepare(
      `SELECT COALESCE(MAX(sort_order), -1) as max_order FROM auction_items WHERE session_id = ?`,
    )
    .get(input.sessionId) as { max_order: number };

  const pink = isPinkAuction(input.quality);
  const bidMin = pink ? (input.bidMin ?? input.startPrice) : null;
  const bidMax = pink ? (input.bidMax ?? null) : null;
  const startPrice = pink ? (bidMin ?? input.startPrice) : input.startPrice;
  const priceCap = normalizePriceCap(pink ? null : input.priceCap, startPrice);
  const imageData = sanitizeAuctionItemImage(input.imageData);
  const dividendIds = [
    ...new Set(input.dividendMemberIds.map(Number).filter((id) => id > 0)),
  ];

  const insertDiv = database.prepare(
    `INSERT OR IGNORE INTO auction_item_dividends (item_id, member_id) VALUES (?, ?)`,
  );
  const itemId = database.transaction(() => {
    const result = database
      .prepare(
        `INSERT INTO auction_items
         (session_id, name, quality, start_price, bid_increment, image_data, has_image, sort_order, current_price, bid_min, bid_max, price_cap, alliance)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.sessionId,
        input.name.trim(),
        input.quality,
        startPrice,
        input.bidIncrement,
        null,
        0,
        maxOrder.max_order + 1,
        startPrice,
        bidMin,
        bidMax,
        priceCap,
        normalizeAlliance(input.alliance) ?? "one",
      );
    const id = Number(result.lastInsertRowid);
    for (const memberId of dividendIds) {
      if (!getMemberById(memberId)) continue;
      insertDiv.run(id, memberId);
    }
    return id;
  })();

  if (imageData) {
    writeAuctionItemImageFileSync(itemId, imageData);
  }

  upsertItemCatalog({
    name: input.name,
    quality: input.quality,
    startPrice,
    bidIncrement: input.bidIncrement,
    bidMin,
    bidMax,
  });

  return getItemById(itemId, { includeImages: false })!;
}

export function updateAuctionItem(input: {
  itemId: number;
  name: string;
  quality: ItemQuality;
  startPrice: number;
  bidIncrement: number;
  bidMin?: number | null;
  bidMax?: number | null;
  priceCap?: number | null;
  dividendMemberIds?: number[];
  alliance?: AuctionAlliance | null;
}): AuctionItem | null {
  const item = getItemById(input.itemId);
  if (!item) return null;
  if (item.status !== "pending" && item.status !== "cancelled") return null;
  const session = getSessionById(item.sessionId);
  if (!session || session.status === "live" || session.status === "ended") {
    return null;
  }

  const pink = isPinkAuction(input.quality);
  const bidMin = pink ? (input.bidMin ?? input.startPrice) : null;
  const bidMax = pink ? (input.bidMax ?? null) : null;
  const startPrice = pink ? (bidMin ?? input.startPrice) : input.startPrice;
  const priceCap = normalizePriceCap(
    pink ? null : (input.priceCap ?? null),
    startPrice,
  );

  const database = ensureDb();
  database
    .prepare(
      `UPDATE auction_items
       SET name = ?, quality = ?, start_price = ?, bid_increment = ?,
           current_price = ?, bid_min = ?, bid_max = ?, price_cap = ?, alliance = ?
       WHERE id = ?`,
    )
    .run(
      input.name.trim(),
      input.quality,
      startPrice,
      input.bidIncrement,
      startPrice,
      bidMin,
      bidMax,
      priceCap,
      normalizeAlliance(input.alliance) ?? item.alliance ?? "one",
      input.itemId,
    );

  if (input.dividendMemberIds) {
    const uniqueIds = [
      ...new Set(input.dividendMemberIds.map(Number).filter((id) => id > 0)),
    ];
    const insert = database.prepare(
      `INSERT INTO auction_item_dividends (item_id, member_id) VALUES (?, ?)`,
    );
    const tx = database.transaction(() => {
      database
        .prepare(`DELETE FROM auction_item_dividends WHERE item_id = ?`)
        .run(input.itemId);
      for (const memberId of uniqueIds) {
        if (!getMemberById(memberId)) continue;
        insert.run(input.itemId, memberId);
      }
    });
    tx();
  }

  upsertItemCatalog({
    name: input.name,
    quality: input.quality,
    startPrice,
    bidIncrement: input.bidIncrement,
    bidMin,
    bidMax,
  });

  return getItemById(input.itemId);
}

export function deleteAuctionItem(itemId: number): boolean {
  const item = getItemById(itemId);
  if (!item || item.status === "active" || item.status === "sold" || item.status === "voting" || item.status === "rolling") return false;
  const database = ensureDb();
  database
    .prepare(`DELETE FROM auction_item_dividends WHERE item_id = ?`)
    .run(itemId);
  database.prepare(`DELETE FROM auction_item_votes WHERE item_id = ?`).run(itemId);
  database.prepare(`DELETE FROM auction_item_rolls WHERE item_id = ?`).run(itemId);
  database
    .prepare(`DELETE FROM auction_price_cap_rolls WHERE item_id = ?`)
    .run(itemId);
  const result = database
    .prepare(`DELETE FROM auction_items WHERE id = ?`)
    .run(itemId);
  if (result.changes > 0) removeAuctionItemImageFile(itemId);
  return result.changes > 0;
}

export function addEvent(
  sessionId: number,
  kind: string,
  message: string,
): void {
  ensureDb()
    .prepare(
      `INSERT INTO auction_events (session_id, kind, message) VALUES (?, ?, ?)`,
    )
    .run(sessionId, kind, message);
}

export function listEvents(sessionId: number, limit = 20): AuctionEvent[] {
  const rows = ensureDb()
    .prepare(
      `SELECT id, session_id, kind, message, created_at
       FROM auction_events WHERE session_id = ?
       ORDER BY id DESC LIMIT ?`,
    )
    .all(sessionId, limit) as Array<{
    id: number;
    session_id: number;
    kind: string;
    message: string;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    sessionId: r.session_id,
    kind: r.kind,
    message: r.message,
    createdAt: r.created_at,
  }));
}

export function listBids(sessionId: number, limit = 30): AuctionBid[] {
  const rows = ensureDb()
    .prepare(
      `SELECT b.*, m.name as member_name
       FROM auction_bids b
       JOIN members m ON m.id = b.member_id
       WHERE b.session_id = ?
       ORDER BY b.id DESC LIMIT ?`,
    )
    .all(sessionId, limit) as Array<{
    id: number;
    session_id: number;
    item_id: number;
    member_id: number;
    member_name: string;
    amount: number;
    is_anonymous: number;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    sessionId: r.session_id,
    itemId: r.item_id,
    memberId: r.member_id,
    memberName: r.member_name,
    amount: r.amount,
    isAnonymous: false,
    createdAt: r.created_at,
  }));
}

export function countBidsForItem(itemId: number): number {
  const row = ensureDb()
    .prepare(`SELECT COUNT(*) as count FROM auction_bids WHERE item_id = ?`)
    .get(itemId) as { count: number };
  return row.count;
}

export function listStandingBids(itemId: number) {
  const rows = ensureDb()
    .prepare(
      `SELECT b.member_id as memberId, m.name as memberName, b.amount
       FROM auction_bids b
       JOIN members m ON m.id = b.member_id
       WHERE b.item_id = ?
         AND b.id = (
           SELECT MAX(b2.id) FROM auction_bids b2
           WHERE b2.item_id = b.item_id AND b2.member_id = b.member_id
         )
       ORDER BY b.amount DESC, b.id ASC`,
    )
    .all(itemId) as Array<{
    memberId: number;
    memberName: string;
    amount: number;
  }>;
  return rows;
}

function listItemVotes(itemId: number) {
  return ensureDb()
    .prepare(
      `SELECT voter_member_id as voterId, candidate_member_id as candidateId
       FROM auction_item_votes WHERE item_id = ?`,
    )
    .all(itemId) as Array<{ voterId: number; candidateId: number }>;
}

function listPriceCapRolls(itemId: number) {
  return ensureDb()
    .prepare(
      `SELECT id, member_id as memberId, points
       FROM auction_price_cap_rolls
       WHERE item_id = ?
       ORDER BY points DESC, id ASC`,
    )
    .all(itemId) as Array<{ id: number; memberId: number; points: number }>;
}

function awardPriceCapItem(
  item: AuctionItem,
  winnerMemberId: number,
  points: number | null,
): AuctionItem | null {
  const cap = item.priceCap;
  if (cap == null) return getItemById(item.id);
  const winner = getMemberById(winnerMemberId);
  const info = ensureDb()
    .prepare(
      `UPDATE auction_items
       SET status = 'sold', winner_member_id = ?, sold_price = ?, current_price = ?, closed_at = ?
       WHERE id = ? AND status = 'rolling'`,
    )
    .run(winnerMemberId, cap, cap, nowIso(), item.id);
  if (info.changes === 0) return getItemById(item.id);
  recordItemSale({
    itemId: item.id,
    sessionId: item.sessionId,
    itemName: item.name,
    quality: item.quality,
    soldPrice: cap,
    winnerMemberId,
    winnerName: winner?.name ?? null,
  });
  applyWinnerBalance({
    memberId: winnerMemberId,
    auctionSessionId: item.sessionId,
    itemId: item.id,
    price: cap,
  });
  const detail =
    points == null
      ? "限价无人掷点，按到价出价"
      : points === 100
        ? "限价掷点 100 点"
        : `限价掷点 ${points} 点`;
  addEvent(
    item.sessionId,
    "sold",
    `${item.name} 成交 ¥${cap}，得主 ${winner?.name ?? "未知"}（${detail}）`,
  );
  finishSessionIfIdle(item.sessionId);
  return getItemById(item.id);
}

function beginPriceCapRoll(item: AuctionItem, cap: number): void {
  maybeExtendItemOnBid(item.id, item.sessionId);
  const fresh = getItemById(item.id) ?? item;
  const session = getSessionById(item.sessionId);
  const endMs = resolveItemEndMs(fresh.endsAt, session?.endsAt);
  const rollEnds =
    endMs != null ? new Date(endMs).toISOString() : fresh.endsAt ?? session?.endsAt ?? null;
  ensureDb()
    .prepare(
      `UPDATE auction_items
       SET status = 'rolling', current_price = ?, roll_ends_at = ?
       WHERE id = ? AND status = 'active'`,
    )
    .run(cap, rollEnds, item.id);
  addEvent(
    item.sessionId,
    "item",
    `${item.name} 出价达到限价 ¥${cap}，改为掷 1–100 点。跟这件的拍卖时间走，不会马上结束。最后一分钟有新掷点再加 60 秒。先掷到 100 点的人按限价获得。`,
  );
}

export function rollPriceCapPoints(input: {
  itemId: number;
  memberId: number;
  random?: () => number;
}): { points: number; item: AuctionItem } {
  const database = ensureDb();
  return database.transaction(() => {
    const item = getItemById(input.itemId);
    if (!item || item.priceCap == null || isPinkAuction(item.quality)) {
      throw new Error("这件拍品不用限价掷点");
    }
    if (item.status !== "rolling") throw new Error("掷点已结束");
    const member = getMemberById(input.memberId);
    if (!member) throw new Error("成员不存在");
    if (member.status === "exited") throw new Error("该成员已清退，无法掷点");
    const existing = database
      .prepare(
        `SELECT points FROM auction_price_cap_rolls WHERE item_id = ? AND member_id = ?`,
      )
      .get(item.id, input.memberId) as { points: number } | undefined;
    if (existing) throw new Error(`你已经掷出 ${existing.points} 点`);

    const points = rollDie(input.random);
    database
      .prepare(
        `INSERT INTO auction_price_cap_rolls (item_id, member_id, points) VALUES (?, ?, ?)`,
      )
      .run(item.id, input.memberId, points);

    if (points === 100) {
      const sold = awardPriceCapItem(item, input.memberId, 100);
      invalidateLiteRoomCache();
      return { points, item: sold ?? item };
    }

    maybeExtendItemOnBid(item.id, item.sessionId);

    const prev = database
      .prepare(
        `SELECT MAX(points) as high FROM auction_price_cap_rolls
         WHERE item_id = ? AND member_id != ?`,
      )
      .get(item.id, input.memberId) as { high: number | null };
    const previousHigh = prev?.high ?? 0;
    if (points > previousHigh) {
      addEvent(item.sessionId, "item", `${item.name} 当前最高 ${points} 点`);
    }
    const updated = getItemById(item.id) ?? item;
    updated.myRollPoints = points;
    updated.highRollPoints = Math.max(points, previousHigh);
    invalidateLiteRoomCache();
    return { points, item: updated };
  })();
}

export function resolvePriceCapRoll(
  itemId: number,
  force = false,
): AuctionItem | null {
  const item = getItemById(itemId);
  if (!item || item.status !== "rolling") return item;
  if (item.priceCap == null || isPinkAuction(item.quality)) return item;
  const session = getSessionById(item.sessionId);
  const endMs =
    parseEndMs(item.rollEndsAt) ??
    resolveItemEndMs(item.endsAt, session?.endsAt);
  const timedOut = endMs != null && endMs <= Date.now();
  if (!force && !timedOut) return item;

  const rolls = listPriceCapRolls(itemId);
  if (rolls.length > 0) {
    const winner = [...rolls].sort(
      (a, b) => b.points - a.points || a.id - b.id,
    )[0];
    return awardPriceCapItem(item, winner.memberId, winner.points);
  }

  const bid = ensureDb()
    .prepare(
      `SELECT member_id as memberId FROM auction_bids
       WHERE item_id = ?
       ORDER BY amount DESC, id ASC
       LIMIT 1`,
    )
    .get(itemId) as { memberId: number } | undefined;
  if (!bid) {
    ensureDb()
      .prepare(
        `UPDATE auction_items SET status = 'unsold', closed_at = ? WHERE id = ? AND status = 'rolling'`,
      )
      .run(nowIso(), item.id);
    addEvent(item.sessionId, "unsold", `${item.name} 流拍（限价掷点无人出价）`);
    finishSessionIfIdle(item.sessionId);
    return getItemById(item.id);
  }
  return awardPriceCapItem(item, bid.memberId, null);
}

export function attachPriceCapRoomFields(
  item: AuctionItem,
  viewerMemberId?: number,
): AuctionItem {
  if (item.priceCap == null || isPinkAuction(item.quality)) return item;
  if (item.status !== "rolling" && item.status !== "sold") return item;
  const rolls = listPriceCapRolls(item.id);
  const high = rolls.reduce((max, row) => Math.max(max, row.points), 0);
  const mine =
    viewerMemberId != null
      ? (rolls.find((row) => row.memberId === viewerMemberId)?.points ?? null)
      : null;
  return {
    ...item,
    myRollPoints: mine,
    highRollPoints: rolls.length > 0 ? high : null,
    rolls: [],
  };
}

function listItemRolls(itemId: number) {
  return ensureDb()
    .prepare(
      `SELECT r.member_id as memberId, m.name as memberName, r.points
       FROM auction_item_rolls r
       JOIN members m ON m.id = r.member_id
       WHERE r.item_id = ?
       ORDER BY r.points DESC, r.id ASC`,
    )
    .all(itemId) as Array<{
    memberId: number;
    memberName: string;
    points: number;
  }>;
}

function secondsFromNow(seconds: number) {
  return new Date(Date.now() + seconds * 1000).toISOString();
}

function finishPinkItem(
  item: AuctionItem,
  result: { memberId: number; amount: number; reason: string },
) {
  const winner = getMemberById(result.memberId);
  ensureDb()
    .prepare(
      `UPDATE auction_items
       SET status = 'sold', winner_member_id = ?, sold_price = ?, current_price = ?, closed_at = ?
       WHERE id = ?`,
    )
    .run(result.memberId, result.amount, result.amount, nowIso(), item.id);
  recordItemSale({
    itemId: item.id,
    sessionId: item.sessionId,
    itemName: item.name,
    quality: item.quality,
    soldPrice: result.amount,
    winnerMemberId: result.memberId,
    winnerName: winner?.name ?? null,
  });
  applyWinnerBalance({
    memberId: result.memberId,
    auctionSessionId: item.sessionId,
    itemId: item.id,
    price: result.amount,
  });
  const reasonLabel =
    result.reason === "votes"
      ? "投票"
      : result.reason === "price"
        ? "同票价高"
        : "掷点";
  addEvent(
    item.sessionId,
    "sold",
        `${item.name} 成交 ¥${result.amount}，得主 ${winner?.name ?? "未知"}（特殊粉色·${reasonLabel}）`,
  );
}

function unsoldPinkItem(item: AuctionItem) {
  ensureDb()
    .prepare(
      `UPDATE auction_items SET status = 'unsold', closed_at = ? WHERE id = ?`,
    )
    .run(nowIso(), item.id);
  addEvent(item.sessionId, "unsold", `${item.name} 流拍（粉色无有效出价）`);
}

function beginPinkVote(itemId: number) {
  const item = getItemById(itemId);
  if (!item || item.status !== "active" || !isPinkAuction(item.quality)) {
    return null;
  }
  const bids = listStandingBids(itemId);
  if (!bids.length) {
    unsoldPinkItem(item);
    return getItemById(itemId);
  }
  ensureDb()
    .prepare(
      `UPDATE auction_items
       SET status = 'voting', vote_ends_at = ?
       WHERE id = ?`,
    )
    .run(secondsFromNow(PINK_VOTE_SECONDS), itemId);
  addEvent(
    item.sessionId,
    "vote",
    `${item.name} 出价结束，参与者开始匿名投票（${PINK_VOTE_SECONDS} 秒）`,
  );
  return getItemById(itemId);
}

function applyPinkContest(itemId: number, rollClosed: boolean) {
  const item = getItemById(itemId);
  if (!item || (item.status !== "voting" && item.status !== "rolling")) {
    return null;
  }
  const bids = listStandingBids(itemId);
  const votes = listItemVotes(itemId);
  const rolls = listItemRolls(itemId);
  const voteClosed =
    item.status === "rolling" ||
    item.status === "voting";
  // voteClosed true when resolving from timeout or all votes; caller decides.
  const result = resolvePinkContest({
    bids,
    votes,
    rolls,
    voteClosed,
    rollClosed,
  });
  if (result.kind === "unsold") {
    unsoldPinkItem(item);
    finishSessionIfIdle(item.sessionId);
    return getItemById(itemId);
  }
  if (result.kind === "wait_votes") return item;
  if (result.kind === "wait_roll") {
    if (item.status !== "rolling") {
      ensureDb()
        .prepare(
          `UPDATE auction_items
           SET status = 'rolling', roll_ends_at = ?
           WHERE id = ?`,
        )
        .run(secondsFromNow(PINK_ROLL_SECONDS), itemId);
      addEvent(
        item.sessionId,
        "roll",
        `${item.name} 同票同价，进入掷点（1–100，不可重复）`,
      );
    }
    return getItemById(itemId);
  }
  finishPinkItem(item, result);
  finishSessionIfIdle(item.sessionId);
  return getItemById(itemId);
}

export function resolvePinkVoting(itemId: number) {
  const item = getItemById(itemId);
  if (!item || item.status !== "voting") return null;
  const need =
    item.dividendMemberIds.length || getItemDividendIds(item.id).length;
  const cast = listItemVotes(itemId).length;
  const timedOut =
    Boolean(item.voteEndsAt) &&
    new Date(item.voteEndsAt!).getTime() <= Date.now();
  if (cast < need && !timedOut) return item;
  return applyPinkContest(itemId, false);
}

export function resolvePinkRolling(itemId: number) {
  const item = getItemById(itemId);
  if (!item || item.status !== "rolling") return null;
  const timedOut =
    Boolean(item.rollEndsAt) &&
    new Date(item.rollEndsAt!).getTime() <= Date.now();
  const bids = listStandingBids(itemId);
  const preview = resolvePinkContest({
    bids,
    votes: listItemVotes(itemId),
    rolls: listItemRolls(itemId),
    voteClosed: true,
    rollClosed: false,
  });
  if (preview.kind === "wait_roll" && !timedOut) return item;
  return applyPinkContest(itemId, timedOut || preview.kind !== "wait_roll");
}

export function castPinkVote(input: {
  itemId: number;
  voterMemberId: number;
  candidateMemberId: number;
}) {
  const item = getItemById(input.itemId);
  if (!item || item.status !== "voting") {
    throw new Error("当前不是投票阶段");
  }
  if (!item.dividendMemberIds.includes(input.voterMemberId)) {
    const roster = getItemDividendIds(item.id);
    if (!roster.includes(input.voterMemberId)) {
      throw new Error("仅本拍品参与者可以投票");
    }
  }
  const bids = listStandingBids(item.id);
  if (!bids.some((b) => b.memberId === input.candidateMemberId)) {
    throw new Error("只能投给已出价的参与者");
  }
  ensureDb()
    .prepare(
      `INSERT INTO auction_item_votes (item_id, voter_member_id, candidate_member_id)
       VALUES (?, ?, ?)
       ON CONFLICT(item_id, voter_member_id)
       DO UPDATE SET candidate_member_id = excluded.candidate_member_id`,
    )
    .run(item.id, input.voterMemberId, input.candidateMemberId);
  addEvent(
    item.sessionId,
    "vote",
    `${item.name} 收到一票（匿名）`,
  );
  resolvePinkVoting(item.id);
  invalidateLiteRoomCache();
  return getItemById(item.id)!;
}

export function rollPinkPoints(input: { itemId: number; memberId: number }) {
  const item = getItemById(input.itemId);
  if (!item || item.status !== "rolling") {
    throw new Error("当前不是掷点阶段");
  }
  const preview = resolvePinkContest({
    bids: listStandingBids(item.id),
    votes: listItemVotes(item.id),
    rolls: listItemRolls(item.id),
    voteClosed: true,
    rollClosed: false,
  });
  const tied =
    preview.kind === "wait_roll" ? preview.memberIds : [];
  if (!tied.includes(input.memberId)) {
    throw new Error("只有平票平价的参与者可以掷点");
  }
  const existing = listItemRolls(item.id).find(
    (row) => row.memberId === input.memberId,
  );
  if (existing) {
    throw new Error(`你已经掷出 ${existing.points} 点`);
  }
  let points: number | null = null;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const taken = listItemRolls(item.id).map((row) => row.points);
    points = pickUnusedRoll(taken);
    if (points == null) throw new Error("点数已满");
    try {
      ensureDb()
        .prepare(
          `INSERT INTO auction_item_rolls (item_id, member_id, points) VALUES (?, ?, ?)`,
        )
        .run(item.id, input.memberId, points);
      break;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/UNIQUE/i.test(msg)) throw err;
      points = null;
    }
  }
  if (points == null) throw new Error("掷点失败，请再试一次");
  const member = getMemberById(input.memberId);
  addEvent(
    item.sessionId,
    "roll",
    `${member?.name ?? "参与者"} 掷出 ${points} 点`,
  );
  resolvePinkRolling(item.id);
  invalidateLiteRoomCache();
  return { points, item: getItemById(item.id)! };
}

export function attachPinkRoomFields(
  item: AuctionItem,
  viewerMemberId?: number,
): AuctionItem {
  if (!isPinkAuction(item.quality)) return item;
  if (
    item.status !== "active" &&
    item.status !== "voting" &&
    item.status !== "rolling" &&
    item.status !== "sold"
  ) {
    return item;
  }
  const standingBids = listStandingBids(item.id);
  const votes = listItemVotes(item.id);
  const rolls = listItemRolls(item.id);
  const myVote =
    viewerMemberId != null
      ? (votes.find((v) => v.voterId === viewerMemberId)?.candidateId ?? null)
      : null;
  const myRoll =
    viewerMemberId != null
      ? (rolls.find((r) => r.memberId === viewerMemberId)?.points ?? null)
      : null;
  const contest = resolvePinkContest({
    bids: standingBids,
    votes,
    rolls,
    voteClosed: item.status === "rolling" || item.status === "sold",
    rollClosed: item.status === "sold",
  });
  const tiedMemberIds =
    contest.kind === "wait_roll" ? contest.memberIds : [];
  return {
    ...item,
    standingBids,
    voteCastCount: votes.length,
    voteNeed:
      item.dividendMemberIds.length || getItemDividendIds(item.id).length,
    myVoteCandidateId: myVote,
    myRollPoints: myRoll,
    tiedMemberIds,
    rolls: item.status === "rolling" || item.status === "sold" ? rolls : [],
  };
}

function nowIso() {
  return new Date().toISOString();
}

export function activateAllPendingItems(sessionId: number): AuctionItem[] {
  const database = ensureDb();
  const pending = database
    .prepare(
      `SELECT * FROM auction_items
       WHERE session_id = ? AND status = 'pending'
       ORDER BY sort_order ASC, id ASC`,
    )
    .all(sessionId) as ItemRow[];

  if (pending.length === 0) {
    database
      .prepare(
        `UPDATE auction_sessions SET current_item_id = NULL WHERE id = ?`,
      )
      .run(sessionId);
    return [];
  }

  const activatedAt = nowIso();
  const session = getSessionById(sessionId);
  const sessionEndsAt = session?.endsAt ?? null;
  const update = database.prepare(
    `UPDATE auction_items
     SET status = 'active', activated_at = ?, current_price = start_price, ends_at = ?
     WHERE id = ?`,
  );
  const tx = database.transaction(() => {
    for (const row of pending) {
      const itemEndsAt = sessionEndsAt
        ? plannedLotEndIso(sessionEndsAt, row.quality)
        : null;
      update.run(activatedAt, itemEndsAt, row.id);
    }
    database
      .prepare(
        `UPDATE auction_sessions SET current_item_id = ? WHERE id = ?`,
      )
      .run(pending[0].id, sessionId);
  });
  tx();

  addEvent(
    sessionId,
    "item",
    `本场 ${pending.length} 件拍品同时开拍`,
  );
  return pending.map((row) => getItemById(row.id)!).filter(Boolean);
}

/** @deprecated sequential mode; prefer activateAllPendingItems */
export function activateNextItem(sessionId: number): AuctionItem | null {
  const activated = activateAllPendingItems(sessionId);
  return activated[0] ?? null;
}

export function closeItem(itemId: number): AuctionItem | null {
  const item = getItemById(itemId);
  if (!item || item.status !== "active") return null;
  invalidateLiteRoomCache();

  if (isPinkAuction(item.quality)) {
    return beginPinkVote(itemId);
  }

  const topBid = ensureDb()
    .prepare(
      `SELECT member_id, amount FROM auction_bids
       WHERE item_id = ? ORDER BY amount DESC, id ASC LIMIT 1`,
    )
    .get(item.id) as { member_id: number; amount: number } | undefined;

  if (topBid) {
    ensureDb()
      .prepare(
        `UPDATE auction_items
         SET status = 'sold', winner_member_id = ?, sold_price = ?, current_price = ?, closed_at = ?
         WHERE id = ?`,
      )
      .run(topBid.member_id, topBid.amount, topBid.amount, nowIso(), item.id);
    const winner = getMemberById(topBid.member_id);
    recordItemSale({
      itemId: item.id,
      sessionId: item.sessionId,
      itemName: item.name,
      quality: item.quality,
      soldPrice: topBid.amount,
      winnerMemberId: topBid.member_id,
      winnerName: winner?.name ?? null,
    });
    addEvent(
      item.sessionId,
      "sold",
      `${item.name} 成交 ¥${topBid.amount}，得主 ${winner?.name ?? "未知"}`,
    );
    applyWinnerBalance({
      memberId: topBid.member_id,
      auctionSessionId: item.sessionId,
      itemId: item.id,
      price: topBid.amount,
    });
  } else {
    ensureDb()
      .prepare(
        `UPDATE auction_items SET status = 'unsold', closed_at = ? WHERE id = ?`,
      )
      .run(nowIso(), item.id);
    addEvent(item.sessionId, "unsold", `${item.name} 流拍`);
  }

  return getItemById(item.id);
}

export function sessionHasOpenFloor(sessionId: number) {
  const row = ensureDb()
    .prepare(
      `SELECT COUNT(*) as count FROM auction_items
       WHERE session_id = ?
         AND status IN ('active', 'voting', 'rolling')`,
    )
    .get(sessionId) as { count: number };
  return row.count > 0;
}

export function closeAllActiveItems(sessionId: number): void {
  const active = ensureDb()
    .prepare(
      `SELECT id FROM auction_items WHERE session_id = ? AND status = 'active'`,
    )
    .all(sessionId) as Array<{ id: number }>;
  for (const row of active) {
    closeItem(row.id);
  }
}

function finishSessionIfIdle(sessionId: number): AuctionSession {
  if (sessionHasOpenFloor(sessionId)) {
    return getSessionById(sessionId)!;
  }

  ensureDb()
    .prepare(
      `UPDATE auction_items SET status = 'cancelled', closed_at = ?
       WHERE session_id = ? AND status = 'pending'`,
    )
    .run(nowIso(), sessionId);

  ensureDb()
    .prepare(
      `UPDATE auction_sessions
       SET status = 'ended', ends_at = COALESCE(ends_at, ?), current_item_id = NULL
       WHERE id = ?`,
    )
    .run(nowIso(), sessionId);

  addEvent(sessionId, "system", "拍卖已结束");
  creditFinishedAuctionToBalance(sessionId);
  invalidateLiteRoomCache();
  return getSessionById(sessionId)!;
}

/** Put this ended auction's dividend shares onto each member's balance. */
function creditFinishedAuctionToBalance(sessionId: number) {
  if (isDividendsCalculated(sessionId)) return;
  if (sessionExcludedFromBalance(sessionId)) return;
  const session = getSessionById(sessionId);
  if (!session || session.status !== "ended") return;
  calculateDividends(sessionId);
}

export function endAuctionSession(sessionId: number): AuctionSession {
  const session = getSessionById(sessionId);
  if (!session) throw new Error("拍卖场次不存在");

  closeAllActiveItems(sessionId);
  const rolling = ensureDb()
    .prepare(
      `SELECT id FROM auction_items WHERE session_id = ? AND status = 'rolling'`,
    )
    .all(sessionId) as Array<{ id: number }>;
  for (const row of rolling) {
    const item = getItemById(row.id);
    if (item && item.priceCap != null && !isPinkAuction(item.quality)) {
      resolvePriceCapRoll(row.id, true);
    }
  }
  return finishSessionIfIdle(sessionId);
}

export function closeCurrentItem(sessionId: number): AuctionItem | null {
  const session = getSessionById(sessionId);
  if (!session?.currentItemId) return null;
  return closeItem(session.currentItemId);
}

export function startAuctionSession(
  sessionId: number,
  options?: { forceNow?: boolean },
): AuctionSession {
  const session = getSessionById(sessionId);
  if (!session) throw new Error("拍卖场次不存在");
  if (session.status === "live") return session;
  if (session.status === "ended") throw new Error("场次已结束");

  const otherLive = ensureDb()
    .prepare(
      `SELECT id FROM auction_sessions WHERE status = 'live' AND id != ? LIMIT 1`,
    )
    .get(sessionId) as { id: number } | undefined;
  if (otherLive) {
    throw new Error("已有进行中的拍卖，请先结束再开始本场");
  }

  const items = listItems(sessionId);
  if (items.length === 0) throw new Error("请先添加拍品");

  const startedAt = new Date();
  const endsAt = new Date(
    startedAt.getTime() + session.durationMinutes * 60 * 1000,
  );

  ensureDb()
    .prepare(
      `UPDATE auction_sessions
       SET status = 'live', started_at = ?, ends_at = ?, scheduled_start = COALESCE(scheduled_start, ?)
       WHERE id = ?`,
    )
    .run(
      startedAt.toISOString(),
      endsAt.toISOString(),
      options?.forceNow ? startedAt.toISOString() : session.scheduledStart,
      sessionId,
    );

  addEvent(
    sessionId,
    "system",
    `拍卖开始，${items.length} 件拍品同时竞拍，时长 ${session.durationMinutes} 分钟`,
  );
  activateAllPendingItems(sessionId);
  extendSessionClockForPink(sessionId);
  invalidateLiteRoomCache();
  return getSessionById(sessionId)!;
}

function plannedSessionEndMs(session: AuctionSession) {
  if (session.startedAt) {
    const started = Date.parse(session.startedAt);
    if (Number.isFinite(started)) {
      return started + session.durationMinutes * 60_000;
    }
  }
  return parseEndMs(session.endsAt);
}

function extendSessionClockForPink(sessionId: number) {
  const session = getSessionById(sessionId);
  if (!session?.endsAt) return;
  const planned = plannedSessionEndMs(session);
  if (planned == null) return;
  const pinkEndIso = new Date(planned + PINK_EXTRA_MS).toISOString();
  const openPink = ensureDb()
    .prepare(
      `SELECT id, quality, ends_at, status FROM auction_items
       WHERE session_id = ? AND status IN ('active', 'voting', 'rolling')`,
    )
    .all(sessionId) as Array<{
    id: number;
    quality: string | null;
    ends_at: string | null;
    status: string;
  }>;
  let hasPink = false;
  for (const row of openPink) {
    if (!isPinkLotQuality(row.quality)) continue;
    hasPink = true;
    if (row.status !== "active") continue;
    const current = resolveItemEndMs(row.ends_at, session.endsAt);
    if (current != null && current < planned + PINK_EXTRA_MS) {
      ensureDb()
        .prepare(`UPDATE auction_items SET ends_at = ? WHERE id = ?`)
        .run(pinkEndIso, row.id);
    }
  }
  if (!hasPink) return;
  const sessionEnds = laterIso(session.endsAt, pinkEndIso);
  if (sessionEnds !== session.endsAt) {
    ensureDb()
      .prepare(`UPDATE auction_sessions SET ends_at = ? WHERE id = ?`)
      .run(sessionEnds, sessionId);
  }
}

function freezeSharedItemClocks(
  sessionId: number,
  sessionEndsAt: string | null | undefined,
) {
  if (!sessionEndsAt) return;
  const session = getSessionById(sessionId);
  const plannedMs = session ? plannedSessionEndMs(session) : parseEndMs(sessionEndsAt);
  const plannedIso =
    plannedMs != null ? new Date(plannedMs).toISOString() : sessionEndsAt;
  const rows = ensureDb()
    .prepare(
      `SELECT id, quality FROM auction_items
       WHERE session_id = ? AND status = 'active' AND ends_at IS NULL`,
    )
    .all(sessionId) as Array<{ id: number; quality: string | null }>;
  const update = ensureDb().prepare(
    `UPDATE auction_items SET ends_at = ? WHERE id = ?`,
  );
  for (const row of rows) {
    update.run(plannedLotEndIso(plannedIso, row.quality), row.id);
  }
}

function maybeExtendItemOnBid(itemId: number, sessionId: number) {
  const item = getItemById(itemId);
  const session = getSessionById(sessionId);
  if (!item || !session) return;

  freezeSharedItemClocks(session.id, session.endsAt);

  const result = applyLastMinuteExtend(
    resolveItemEndMs(item.endsAt, session.endsAt),
    Date.now(),
  );
  if (!result.extended || !result.endsAtIso) return;

  ensureDb()
    .prepare(`UPDATE auction_items SET ends_at = ? WHERE id = ?`)
    .run(result.endsAtIso, item.id);
  if (
    item.priceCap != null &&
    !isPinkAuction(item.quality) &&
    item.status === "rolling"
  ) {
    ensureDb()
      .prepare(
        `UPDATE auction_items SET roll_ends_at = ? WHERE id = ? AND status = 'rolling'`,
      )
      .run(result.endsAtIso, item.id);
  }

  const sessionEnds = laterIso(session.endsAt, result.endsAtIso);
  if (sessionEnds !== session.endsAt) {
    ensureDb()
      .prepare(`UPDATE auction_sessions SET ends_at = ? WHERE id = ?`)
      .run(sessionEnds, session.id);
  }

  addEvent(
    session.id,
    "item",
    item.status === "rolling"
      ? `${item.name} 最后一分钟有人掷点，本件加时 60 秒`
      : `${item.name} 最后一分钟有出价，本件加时 60 秒`,
  );
}

function closeDueActiveItems(sessionId: number) {
  const session = getSessionById(sessionId);
  if (!session) return;

  freezeSharedItemClocks(session.id, session.endsAt);
  extendSessionClockForPink(sessionId);
  const refreshed = getSessionById(sessionId) ?? session;
  const now = Date.now();
  const active = ensureDb()
    .prepare(
      `SELECT id, ends_at FROM auction_items
       WHERE session_id = ? AND status = 'active'`,
    )
    .all(sessionId) as Array<{ id: number; ends_at: string | null }>;

  for (const row of active) {
    const endMs = resolveItemEndMs(row.ends_at, refreshed.endsAt);
    if (itemIsDue(endMs, now)) {
      closeItem(row.id);
    }
  }
}

const bidCooldownAt = new Map<string, number>();

function noteSuccessfulBid(memberId: number, itemId: number) {
  bidCooldownAt.set(`${memberId}:${itemId}`, Date.now());
  invalidateLiteRoomCache();
}

export function placeBid(input: {
  sessionId: number;
  itemId: number;
  memberId: number;
  amount: number;
}): { bid: AuctionBid; item: AuctionItem } {
  const session = getSessionById(input.sessionId);
  if (!session || session.status !== "live") {
    throw new Error("当前没有进行中的拍卖");
  }
  const item = getItemById(input.itemId);
  if (!item || item.sessionId !== input.sessionId) {
    throw new Error("拍品不存在");
  }
  if (
    item.status === "rolling" &&
    item.priceCap != null &&
    !isPinkAuction(item.quality)
  ) {
    throw new Error("已到限价，不能再出价");
  }
  if (item.status !== "active") {
    throw new Error("该拍品当前不可出价");
  }
  const itemEndMs = resolveItemEndMs(item.endsAt, session.endsAt);
  if (itemIsDue(itemEndMs, Date.now())) {
    closeItem(item.id);
    finishSessionIfIdle(input.sessionId);
    throw new Error("该拍品已截止出价");
  }

  const member = getMemberById(input.memberId);
  if (!member) throw new Error("成员不存在");
  if (member.status === "exited") throw new Error("该成员已清退，无法出价");

  const cooldownKey = `${input.memberId}:${input.itemId}`;
  const lastBidAt = bidCooldownAt.get(cooldownKey) ?? 0;
  if (Date.now() - lastBidAt < 1000) {
    throw new Error("出价太快，请稍后再试");
  }

  if (isPinkAuction(item.quality)) {
    const low = item.bidMin ?? item.startPrice;
    const high = item.bidMax;
    if (high == null || !(high > low)) {
      throw new Error("粉色拍品未设置有效限价");
    }
    if (input.amount + 1e-9 < low || input.amount - 1e-9 > high) {
      throw new Error(`出价须在 ¥${low}～¥${high} 之间`);
    }

    const placed = ensureDb().transaction(() => {
      ensureDb()
        .prepare(
          `INSERT INTO auction_bids (session_id, item_id, member_id, amount, is_anonymous)
           VALUES (?, ?, ?, ?, 0)`,
        )
        .run(input.sessionId, item.id, input.memberId, input.amount);

      const standing = listStandingBids(item.id);
      const top = standing[0]?.amount ?? input.amount;
      ensureDb()
        .prepare(`UPDATE auction_items SET current_price = ? WHERE id = ?`)
        .run(top, item.id);

      addEvent(
        input.sessionId,
        "bid",
        `${member.name} 出价 ¥${input.amount}（${item.name}）`,
      );
      maybeExtendItemOnBid(item.id, input.sessionId);

      const bidRow = ensureDb()
        .prepare(`SELECT * FROM auction_bids WHERE item_id = ? AND member_id = ? ORDER BY id DESC LIMIT 1`)
        .get(item.id, input.memberId) as {
        id: number;
        session_id: number;
        item_id: number;
        member_id: number;
        amount: number;
        is_anonymous: number;
        created_at: string;
      };
      const updated = getItemById(item.id)!;
      updated.leadingBidderId = standing[0]?.memberId ?? member.id;
      updated.leadingBidderName = standing[0]?.memberName ?? member.name;
      return {
        bid: {
          id: bidRow.id,
          sessionId: bidRow.session_id,
          itemId: bidRow.item_id,
          memberId: bidRow.member_id,
          memberName: member.name,
          amount: bidRow.amount,
          isAnonymous: false,
          createdAt: bidRow.created_at,
        },
        item: updated,
      };
    })();
    noteSuccessfulBid(input.memberId, input.itemId);
    return placed;
  }

  const hasBids = Boolean(
    ensureDb()
      .prepare(`SELECT id FROM auction_bids WHERE item_id = ? LIMIT 1`)
      .get(item.id),
  );
  const cap = item.priceCap;
  if (cap != null && input.amount > cap + 1e-9) {
    throw new Error(`出价不能高于限价 ¥${cap}`);
  }
  const minAmount = nextBidFloor({
    startPrice: item.startPrice,
    currentPrice: item.currentPrice,
    bidIncrement: item.bidIncrement,
    hasBids,
    priceCap: cap,
  });

  if (input.amount + 1e-9 < minAmount) {
    throw new Error(`出价至少 ¥${minAmount}`);
  }

  const placed = ensureDb().transaction(() => {
    const result = ensureDb()
      .prepare(
        `INSERT INTO auction_bids (session_id, item_id, member_id, amount, is_anonymous)
         VALUES (?, ?, ?, ?, 0)`,
      )
      .run(input.sessionId, item.id, input.memberId, input.amount);

    ensureDb()
      .prepare(`UPDATE auction_items SET current_price = ? WHERE id = ?`)
      .run(input.amount, item.id);

    const hitCap = cap != null && input.amount + 1e-9 >= cap;
    if (!hitCap) maybeExtendItemOnBid(item.id, input.sessionId);

    addEvent(
      input.sessionId,
      "bid",
      `${member.name} 出价 ¥${input.amount}（${item.name}）`,
    );

    // One wave when the price first crosses 300, 600, or 1000.
    // A later bid that stays in the same band does not fire again.
    const previousPrice = item.currentPrice;
    const crossed =
      input.amount > 1000 && previousPrice <= 1000
        ? 1000
        : input.amount > 600 && previousPrice <= 600
          ? 600
          : input.amount > 300 && previousPrice <= 300
            ? 300
            : null;
    if (crossed === 1000) {
      addEvent(
        input.sessionId,
        "bid_fanfare_1000",
        `大哥${member.name}牛逼！这件上品灵器非你莫属！`,
      );
    } else if (crossed === 600) {
      addEvent(
        input.sessionId,
        "bid_fanfare_600",
        `${member.name}豪掷：¥${input.amount}，还有谁！`,
      );
    } else if (crossed === 300) {
      addEvent(
        input.sessionId,
        "bid_fanfare_300",
        `${member.name}出价：¥${input.amount}，势必拿下这件物品`,
      );
    }

    if (hitCap && cap != null) beginPriceCapRoll(item, cap);

    const bidRow = ensureDb()
      .prepare(`SELECT * FROM auction_bids WHERE id = ?`)
      .get(Number(result.lastInsertRowid)) as {
      id: number;
      session_id: number;
      item_id: number;
      member_id: number;
      amount: number;
      is_anonymous: number;
      created_at: string;
    };

    const updated = getItemById(item.id)!;
    updated.leadingBidderId = member.id;
    updated.leadingBidderName = member.name;

    return {
      bid: {
        id: bidRow.id,
        sessionId: bidRow.session_id,
        itemId: bidRow.item_id,
        memberId: bidRow.member_id,
        memberName: member.name,
        amount: bidRow.amount,
        isAnonymous: false,
        createdAt: bidRow.created_at,
      },
      item: updated,
    };
  })();
  noteSuccessfulBid(input.memberId, input.itemId);
  return placed;
}

export function advanceAuction(sessionId: number): AuctionSession {
  // Simultaneous mode: "next" is no longer used; ending closes all items.
  return endAuctionSession(sessionId);
}

export function maybeAutoProgress(sessionId: number): AuctionSession | null {
  const session = getSessionById(sessionId);
  if (!session) return null;

  if (session.status === "scheduled" && session.scheduledStart) {
    if (new Date(session.scheduledStart).getTime() <= Date.now()) {
      try {
        return startAuctionSession(sessionId);
      } catch {
        return session;
      }
    }
  }

  if (session.status === "ended") {
    creditFinishedAuctionToBalance(sessionId);
    return getSessionById(sessionId);
  }

  if (session.status === "live") {
    closeDueActiveItems(sessionId);
  }

  const latest = getSessionById(sessionId);
  if (latest?.status === "live") {
    const voting = ensureDb()
      .prepare(
        `SELECT id FROM auction_items WHERE session_id = ? AND status = 'voting'`,
      )
      .all(sessionId) as Array<{ id: number }>;
    for (const row of voting) resolvePinkVoting(row.id);
    const rolling = ensureDb()
      .prepare(
        `SELECT id FROM auction_items WHERE session_id = ? AND status = 'rolling'`,
      )
      .all(sessionId) as Array<{ id: number }>;
    for (const row of rolling) {
      const item = getItemById(row.id);
      if (item && item.priceCap != null && !isPinkAuction(item.quality)) {
        resolvePriceCapRoll(row.id);
      } else {
        resolvePinkRolling(row.id);
      }
    }
    return finishSessionIfIdle(sessionId);
  }

  return getSessionById(sessionId);
}

export function getBelowThresholdMemberIds(thresholdRatio?: number): number[] {
  void thresholdRatio;
  if (!getLeaderboardPowerFilterEnabled()) return [];
  const board = getLeaderboardBoard();
  const failed = new Set(
    board.entries.filter((e) => e.belowThreshold).map((e) => e.memberId),
  );
  for (const member of board.missing) failed.add(member.memberId);
  return [...failed];
}

function parseIneligibleIds(raw: string | null | undefined): number[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.map(Number).filter((id) => id > 0))];
  } catch {
    return [];
  }
}

export function getDividendPowerState(sessionId: number): {
  locked: boolean;
  ineligibleIds: number[] | null;
} {
  const row = ensureDb()
    .prepare(
      `SELECT locked, ineligible_ids FROM auction_dividend_power_state WHERE session_id = ?`,
    )
    .get(sessionId) as
    | { locked: number; ineligible_ids: string }
    | undefined;
  if (!row) return { locked: false, ineligibleIds: null };
  return {
    locked: Number(row.locked) === 1,
    ineligibleIds: parseIneligibleIds(row.ineligible_ids),
  };
}

/** Eligibility used for this session's dividend amounts. Locked or already calculated sessions keep the saved list. */
export function getSessionDividendIneligibleIds(sessionId: number): number[] {
  const state = getDividendPowerState(sessionId);
  if (state.ineligibleIds) return state.ineligibleIds;
  return getBelowThresholdMemberIds();
}

function saveDividendPowerSnapshot(
  sessionId: number,
  ineligibleIds: number[],
  locked: boolean,
) {
  ensureDb()
    .prepare(
      `INSERT INTO auction_dividend_power_state
         (session_id, locked, ineligible_ids, refreshed_at)
       VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(session_id) DO UPDATE SET
         locked = excluded.locked,
         ineligible_ids = excluded.ineligible_ids,
         refreshed_at = excluded.refreshed_at`,
    )
    .run(sessionId, locked ? 1 : 0, JSON.stringify(ineligibleIds));
}

export function setDividendPowerLocked(
  sessionId: number,
  locked: boolean,
): DividendReport {
  const session = getSessionById(sessionId);
  if (!session) throw new Error("场次不存在");
  if (session.status !== "ended") throw new Error("请先结束拍卖");
  if (!isDividendsCalculated(sessionId)) {
    throw new Error("请先计算分红，再锁定");
  }
  const current = getSessionDividendIneligibleIds(sessionId);
  saveDividendPowerSnapshot(sessionId, current, locked);
  addEvent(
    sessionId,
    "dividend",
    locked
      ? "已锁定本场分红战力，之后战力变化不影响这次分红"
      : "已解锁本场分红战力，可刷新后按最新战力重算",
  );
  return getDividendReport(sessionId);
}

export function refreshDividendPower(sessionId: number): {
  report: DividendReport;
  fundTax: number | null;
  balanceTracked: boolean;
} {
  const state = getDividendPowerState(sessionId);
  if (state.locked) {
    throw new Error("分红已锁定，请先解锁再刷新战力");
  }
  return calculateDividends(sessionId);
}

function dividendSharePlan(
  memberIds: number[],
  poolAmount: number,
  ineligible: Set<number>,
): Array<{ memberId: number; shareAmount: number }> {
  const eligible = memberIds.filter((id) => !ineligible.has(id));
  const shares = new Map<number, number>();
  if (eligible.length > 0) {
    const rawShare = poolAmount / eligible.length;
    let allocated = 0;
    eligible.forEach((memberId, index) => {
      const isLast = index === eligible.length - 1;
      const shareAmount = isLast
        ? roundMoney(poolAmount - allocated)
        : roundMoney(rawShare);
      allocated = roundMoney(allocated + shareAmount);
      shares.set(memberId, shareAmount);
    });
  }
  return memberIds.map((memberId) => ({
    memberId,
    shareAmount: shares.get(memberId) ?? 0,
  }));
}

function roundMoney(n: number) {
  return Math.round(n * 100) / 100;
}

function rebuildSessionDividendTotals(sessionId: number) {
  const database = ensureDb();
  const lineRows = database
    .prepare(
      `SELECT member_id, member_name, SUM(share_amount) as total
       FROM auction_item_dividend_lines
       WHERE session_id = ?
       GROUP BY member_id, member_name`,
    )
    .all(sessionId) as Array<{
    member_id: number | null;
    member_name: string;
    total: number;
  }>;

  // Totals are derived only from per-item lines (no separate temporary rows).
  database
    .prepare(`DELETE FROM auction_dividend_entries WHERE session_id = ?`)
    .run(sessionId);

  const insert = database.prepare(
    `INSERT INTO auction_dividend_entries
     (session_id, member_id, member_name, amount, is_temporary, note)
     VALUES (?, ?, ?, ?, 0, NULL)`,
  );

  const totals = new Map<
    string,
    { memberId: number | null; name: string; amount: number }
  >();
  for (const row of lineRows) {
    const key =
      row.member_id != null ? `id:${row.member_id}` : `name:${row.member_name}`;
    const prev = totals.get(key) ?? {
      memberId: row.member_id,
      name: row.member_name,
      amount: 0,
    };
    prev.amount += Number(row.total) || 0;
    totals.set(key, prev);
  }

  const tx = database.transaction(() => {
    for (const value of totals.values()) {
      insert.run(
        sessionId,
        value.memberId,
        value.name,
        roundMoney(value.amount),
      );
    }
    database
      .prepare(
        `UPDATE auction_sessions SET dividends_calculated = 1 WHERE id = ?`,
      )
      .run(sessionId);
  });
  tx();
}

export function listItemDividendLines(
  sessionId: number,
  belowThreshold?: Set<number>,
): ItemDividendLine[] {
  const rows = ensureDb()
    .prepare(
      `SELECT l.*, i.name as item_name
       FROM auction_item_dividend_lines l
       LEFT JOIN auction_items i ON i.id = l.item_id
       WHERE l.session_id = ?
       ORDER BY l.item_id ASC, l.share_amount DESC, l.id ASC`,
    )
    .all(sessionId) as Array<{
    id: number;
    session_id: number;
    item_id: number;
    item_name: string | null;
    member_id: number | null;
    member_name: string;
    sold_price: number;
    tax_rate: number;
    tax_amount: number;
    pool_amount: number;
    share_amount: number;
    is_temporary: number;
  }>;

  const below = belowThreshold ?? new Set(getBelowThresholdMemberIds());
  return rows.map((r) => ({
    id: r.id,
    sessionId: r.session_id,
    itemId: r.item_id,
    itemName: r.item_name || `拍品#${r.item_id}`,
    memberId: r.member_id,
    memberName: r.member_name,
    soldPrice: r.sold_price,
    taxRate: r.tax_rate,
    taxAmount: r.tax_amount,
    poolAmount: r.pool_amount,
    shareAmount: r.share_amount,
    isTemporary: Boolean(r.is_temporary),
    belowThreshold: r.member_id != null ? below.has(r.member_id) : false,
  }));
}

export function getDividendReport(sessionId: number): DividendReport {
  const session = getSessionById(sessionId);
  const belowThresholdMemberIds = getSessionDividendIneligibleIds(sessionId);
  const below = new Set(belowThresholdMemberIds);
  const lines = listItemDividendLines(sessionId, below);
  const totals = listDividends(sessionId, below)
    .filter((d) => !d.isTemporary)
    .map((d) => ({
      ...d,
      belowThreshold: d.memberId != null ? below.has(d.memberId) : false,
    }));

  const linesByItem = new Map<number, ItemDividendLine[]>();
  for (const line of lines) {
    const list = linesByItem.get(line.itemId) ?? [];
    list.push(line);
    linesByItem.set(line.itemId, list);
  }

  const soldItems = listItems(sessionId, {
    includeImages: false,
    includeDividends: false,
  }).filter(
    (i) => i.status === "sold" && i.soldPrice != null && i.soldPrice > 0,
  );

  // Legacy sessions may have totals without per-item lines — require recalculation.
  const rawCalculated = isDividendsCalculated(sessionId);
  const calculated =
    rawCalculated && (lines.length > 0 || soldItems.length === 0);

  const taxRateHint =
    lines[0]?.taxRate ?? session?.taxRate ?? DEFAULT_AUCTION_TAX_RATE;
  const itemGroups: ItemDividendGroup[] = [];

  if (calculated) {
    // After calculation, list every sold item (even empty roster for editing).
    for (const item of soldItems) {
      const itemLines = linesByItem.get(item.id) ?? [];
      const soldPrice = Number(item.soldPrice) || itemLines[0]?.soldPrice || 0;
      const taxRate = itemLines[0]?.taxRate ?? taxRateHint;
      const taxAmount =
        itemLines[0]?.taxAmount ?? roundMoney(soldPrice * taxRate);
      const poolAmount =
        itemLines[0]?.poolAmount ?? roundMoney(soldPrice - taxAmount);
      itemGroups.push({
        itemId: item.id,
        itemName: item.name,
        soldPrice,
        taxRate,
        taxAmount,
        poolAmount,
        lines: itemLines,
      });
    }
  }

  // Include line groups not already covered (pre-calc leftovers / deleted items).
  for (const [itemId, itemLines] of linesByItem.entries()) {
    if (itemGroups.some((g) => g.itemId === itemId)) continue;
    const first = itemLines[0];
    itemGroups.push({
      itemId,
      itemName: first.itemName,
      soldPrice: first.soldPrice,
      taxRate: first.taxRate,
      taxAmount: first.taxAmount,
      poolAmount: first.poolAmount,
      lines: itemLines,
    });
  }

  const grossSales = itemGroups.reduce((s, g) => s + g.soldPrice, 0);
  const taxTotal = itemGroups.reduce((s, g) => s + g.taxAmount, 0);
  const dividendPool = itemGroups.reduce((s, g) => s + g.poolAmount, 0);
  const temporaryTotal = totals
    .filter((t) => t.isTemporary)
    .reduce((s, t) => s + t.amount, 0);
  const payoutTotal = totals.reduce((s, t) => s + t.amount, 0);
  const taxRate =
    itemGroups[0]?.taxRate ?? session?.taxRate ?? DEFAULT_AUCTION_TAX_RATE;

  const summary: DividendSummary = {
    soldCount: itemGroups.length,
    grossSales: roundMoney(grossSales),
    taxRate,
    taxTotal: roundMoney(taxTotal),
    dividendPool: roundMoney(dividendPool),
    payoutTotal: roundMoney(payoutTotal),
    temporaryTotal: roundMoney(temporaryTotal),
  };

  return {
    session,
    calculated,
    taxRate,
    itemGroups,
    totals,
    summary,
    belowThresholdMemberIds,
    powerFilterEnabled: getLeaderboardPowerFilterEnabled(),
    powerLocked: getDividendPowerState(sessionId).locked,
    thresholdPercent: getLeaderboardThresholdPercent(),
  };
}

function auctionTaxSourceKey(sessionId: number) {
  return `auction-tax:${sessionId}`;
}

function auctionTaxPurpose(sessionId: number) {
  const session = getSessionById(sessionId);
  const iso = session?.scheduledStart || session?.startedAt || null;
  if (!iso) return "拍卖税收";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "拍卖税收";
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const label = `${get("month")}月${get("day")}日 ${get("hour")}:${get("minute")}`;
  const purpose = `拍卖税收 ${label}`.trim();
  return purpose.length > 80 ? "拍卖税收" : purpose;
}

/** Book this session's tax into the guild fund. Recalculating updates the same row. */
function recordAuctionTaxInFund(
  sessionId: number,
  taxTotal: number,
): number | null {
  if (sessionExcludedFromBalance(sessionId)) return null;
  const amount = auctionTaxFundAmount(taxTotal);
  const database = ensureDb();
  const sourceKey = auctionTaxSourceKey(sessionId);
  const existing = database
    .prepare(
      `SELECT id FROM guild_fund_entries
       WHERE source_key = ? AND deleted_at IS NULL`,
    )
    .get(sourceKey) as { id: number } | undefined;

  if (amount == null) {
    if (existing) {
      database
        .prepare(
          `UPDATE guild_fund_entries
           SET deleted_at = ?, delete_note = ?, deleted_by = ?
           WHERE id = ? AND deleted_at IS NULL`,
        )
        .run(new Date().toISOString(), "重算后这场没有税额", "拍卖", existing.id);
    }
    return null;
  }

  const purpose = auctionTaxPurpose(sessionId);
  if (existing) {
    database
      .prepare(
        `UPDATE guild_fund_entries
         SET amount = ?, purpose = ?
         WHERE id = ? AND deleted_at IS NULL`,
      )
      .run(amount, purpose, existing.id);
    return amount;
  }

  database
    .prepare(
      `INSERT INTO guild_fund_entries
       (amount, transferred_at, created_by, kind, purpose, source_key)
       VALUES (?, ?, ?, 'in', ?, ?)`,
    )
    .run(amount, new Date().toISOString(), "拍卖", purpose, sourceKey);
  return amount;
}

export function calculateDividends(
  sessionId: number,
  taxRateOverride?: number,
): { report: DividendReport; fundTax: number | null; balanceTracked: boolean } {
  const session = getSessionById(sessionId);
  if (!session) throw new Error("场次不存在");
  if (session.status !== "ended") {
    throw new Error("请先结束拍卖再计算分红");
  }
  if (getDividendPowerState(sessionId).locked) {
    throw new Error("分红已锁定，请先解锁再按最新战力计算");
  }

  const taxRate =
    taxRateOverride != null && Number.isFinite(taxRateOverride)
      ? normalizeAuctionTaxRate(taxRateOverride, session.taxRate)
      : session.taxRate;

  if (taxRateOverride != null) {
    updateSessionTaxRate(sessionId, taxRate);
  }

  const items = listItems(sessionId, { includeImages: false }).filter(
    (i) => i.status === "sold" && i.soldPrice != null && i.soldPrice > 0,
  );

  const database = ensureDb();
  database
    .prepare(`DELETE FROM auction_item_dividend_lines WHERE session_id = ?`)
    .run(sessionId);

  const insertLine = database.prepare(
    `INSERT INTO auction_item_dividend_lines
     (session_id, item_id, member_id, member_name, sold_price, tax_rate, tax_amount, pool_amount, share_amount, is_temporary)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
  );

  const ineligibleIds = getBelowThresholdMemberIds();
  const ineligible = new Set(ineligibleIds);
  const tx = database.transaction(() => {
    for (const item of items) {
      const soldPrice = Number(item.soldPrice) || 0;
      const taxAmount = roundMoney(soldPrice * taxRate);
      const poolAmount = roundMoney(soldPrice - taxAmount);
      const ids = item.dividendMemberIds;
      if (!ids.length) {
        // Still mark calculated; admin can add members per item afterwards.
        continue;
      }
      for (const row of dividendSharePlan(ids, poolAmount, ineligible)) {
        const member = getMemberById(row.memberId);
        if (!member) continue;
        insertLine.run(
          sessionId,
          item.id,
          member.id,
          member.name,
          soldPrice,
          taxRate,
          taxAmount,
          poolAmount,
          row.shareAmount,
        );
      }
    }
  });
  tx();

  rebuildSessionDividendTotals(sessionId);
  saveDividendPowerSnapshot(sessionId, ineligibleIds, false);
  const report = getDividendReport(sessionId);
  const balanceTracked = !sessionExcludedFromBalance(sessionId);
  const fundTax = balanceTracked
    ? recordAuctionTaxInFund(sessionId, report.summary.taxTotal)
    : null;
  const taxLabel = `已计算分红（税率（管理费）${(taxRate * 100).toFixed(1)}%）`;
  addEvent(
    sessionId,
    "dividend",
    balanceTracked && fundTax != null
      ? `${taxLabel}，税额 ${fundTax} 已记入战盟基金`
      : taxLabel,
  );
  return { report, fundTax, balanceTracked };
}

export function setItemDividendMembers(
  itemId: number,
  memberIds: number[],
): DividendReport {
  const item = getItemById(itemId);
  if (!item) throw new Error("拍品不存在");
  if (item.status !== "sold") {
    throw new Error("仅已成交拍品可调整分红名单");
  }

  const uniqueIds = [...new Set(memberIds.map(Number).filter((id) => id > 0))];
  if (uniqueIds.length === 0) {
    throw new Error("请至少保留一名分红成员");
  }

  const database = ensureDb();
  const tx = database.transaction(() => {
    database
      .prepare(`DELETE FROM auction_item_dividends WHERE item_id = ?`)
      .run(itemId);
    const insert = database.prepare(
      `INSERT INTO auction_item_dividends (item_id, member_id) VALUES (?, ?)`,
    );
    for (const id of uniqueIds) {
      if (!getMemberById(id)) continue;
      insert.run(itemId, id);
    }
  });
  tx();

  // Recalculate only this item's lines if session already calculated
  if (!isDividendsCalculated(item.sessionId)) {
    return getDividendReport(item.sessionId);
  }

  const session = getSessionById(item.sessionId);
  const existing = listItemDividendLines(item.sessionId).find(
    (l) => l.itemId === itemId,
  );
  const taxRate =
    existing?.taxRate ?? session?.taxRate ?? DEFAULT_AUCTION_TAX_RATE;
  const soldPrice = Number(item.soldPrice) || 0;
  const taxAmount = roundMoney(soldPrice * taxRate);
  const poolAmount = roundMoney(soldPrice - taxAmount);

  database
    .prepare(
      `DELETE FROM auction_item_dividend_lines WHERE session_id = ? AND item_id = ?`,
    )
    .run(item.sessionId, itemId);

  const insertLine = database.prepare(
    `INSERT INTO auction_item_dividend_lines
     (session_id, item_id, member_id, member_name, sold_price, tax_rate, tax_amount, pool_amount, share_amount, is_temporary)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
  );
  if (getDividendPowerState(item.sessionId).locked) {
    throw new Error("分红已锁定，请先解锁再调整名单");
  }
  const ineligible = new Set(getSessionDividendIneligibleIds(item.sessionId));
  for (const row of dividendSharePlan(uniqueIds, poolAmount, ineligible)) {
    const member = getMemberById(row.memberId);
    if (!member) continue;
    insertLine.run(
      item.sessionId,
      itemId,
      member.id,
      member.name,
      soldPrice,
      taxRate,
      taxAmount,
      poolAmount,
      row.shareAmount,
    );
  }

  rebuildSessionDividendTotals(item.sessionId);
  addEvent(
    item.sessionId,
    "dividend",
    `已调整「${item.name}」分红名单（${uniqueIds.length} 人）`,
  );
  return getDividendReport(item.sessionId);
}

export function listDividends(
  sessionId: number,
  belowThreshold?: Set<number>,
): DividendEntry[] {
  const rows = ensureDb()
    .prepare(
      `SELECT * FROM auction_dividend_entries
       WHERE session_id = ? AND is_temporary = 0
       ORDER BY amount DESC, id ASC`,
    )
    .all(sessionId) as Array<{
    id: number;
    session_id: number;
    member_id: number | null;
    member_name: string;
    amount: number;
    is_temporary: number;
    note: string | null;
  }>;

  const below = belowThreshold ?? new Set(getBelowThresholdMemberIds());
  return rows.map((r) => ({
    id: r.id,
    sessionId: r.session_id,
    memberId: r.member_id,
    memberName: r.member_name,
    amount: r.amount,
    isTemporary: false,
    note: r.note,
    belowThreshold: r.member_id != null ? below.has(r.member_id) : false,
  }));
}

function balanceSessionLabel(iso: string | null) {
  if (!iso) return "拍卖";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "拍卖";
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}年${get("month")}月${get("day")}日 ${get("hour")}:${get("minute")}`;
}

type UnsettledShareRow = {
  member_id: number;
  session_id: number;
  share_amount: number;
  item_name: string;
  session_at: string | null;
};

function listUnsettledShareRows(): UnsettledShareRow[] {
  return ensureDb()
    .prepare(
      `SELECT l.member_id, l.session_id, l.share_amount,
              COALESCE(i.name, '拍品') AS item_name,
              COALESCE(s.scheduled_start, s.created_at) AS session_at
       FROM auction_item_dividend_lines l
       LEFT JOIN auction_items i ON i.id = l.item_id
       LEFT JOIN auction_sessions s ON s.id = l.session_id
       WHERE l.member_id IS NOT NULL
         AND l.is_temporary = 0
         AND NOT EXISTS (
           SELECT 1 FROM member_balance_excluded_sessions x
           WHERE x.session_id = l.session_id
         )
         AND NOT EXISTS (
           SELECT 1 FROM member_balance_settled_sessions b
           WHERE b.member_id = l.member_id AND b.session_id = l.session_id
         )
       ORDER BY l.member_id ASC, session_at DESC, l.session_id DESC, l.id ASC`,
    )
    .all() as UnsettledShareRow[];
}

function loadBalancePaymentSums(): Map<string, number> {
  const rows = ensureDb()
    .prepare(
      `SELECT member_id, dividend_session_id, SUM(amount) as amount
       FROM member_balance_payments
       GROUP BY member_id, dividend_session_id`,
    )
    .all() as Array<{
    member_id: number;
    dividend_session_id: number;
    amount: number;
  }>;
  const sums = new Map<string, number>();
  for (const row of rows) {
    sums.set(
      `${row.member_id}:${row.dividend_session_id}`,
      roundMoney(Number(row.amount) || 0),
    );
  }
  return sums;
}

function consumeBalancePayments(
  memberId: number,
  sessions: MemberBalanceSession[],
  paid: Map<string, number>,
): MemberBalanceSession[] {
  const next: MemberBalanceSession[] = [];
  for (const session of sessions) {
    const used = paid.get(`${memberId}:${session.sessionId}`) ?? 0;
    if (used < 0.005) {
      next.push(session);
      continue;
    }
    const left = roundMoney(session.amount - used);
    if (left < 0.005) continue;
    next.push({
      ...session,
      amount: left,
      items: [
        ...session.items,
        { itemName: "抵扣成交", shareAmount: roundMoney(-used) },
      ],
    });
  }
  return next;
}

/**
 * Sales do not spend dividend balance. The finished auction's shares are
 * added to each member's balance when the session ends.
 */
export function applyWinnerBalance(_input: {
  memberId: number;
  auctionSessionId: number;
  itemId: number;
  price: number;
}): number {
  return 0;
}

function sessionsFromShareRows(rows: UnsettledShareRow[]): MemberBalanceSession[] {
  const sessions: MemberBalanceSession[] = [];
  for (const row of rows) {
    const share = roundMoney(Number(row.share_amount) || 0);
    let session = sessions.find((item) => item.sessionId === row.session_id);
    if (!session) {
      session = {
        sessionId: row.session_id,
        label: balanceSessionLabel(row.session_at),
        amount: 0,
        items: [],
      };
      sessions.push(session);
    }
    session.items.push({ itemName: row.item_name, shareAmount: share });
    session.amount = roundMoney(session.amount + share);
  }
  return sessions;
}

function loadBalanceNotes(): Map<
  number,
  { note: BalancePayoutNoteKind; account: string | null }
> {
  const rows = ensureDb()
    .prepare(
      `SELECT id, balance_note, balance_note_account FROM members`,
    )
    .all() as Array<{
    id: number;
    balance_note: string | null;
    balance_note_account: string | null;
  }>;
  const notes = new Map<
    number,
    { note: BalancePayoutNoteKind; account: string | null }
  >();
  for (const row of rows) {
    const note = normalizeBalancePayoutNote(row.balance_note);
    const account = normalizeBalancePayoutAccount(row.balance_note_account);
    notes.set(row.id, {
      note,
      account: note === "transfer" && account ? account : null,
    });
  }
  return notes;
}

export function setMemberBalanceNote(
  memberId: number,
  note: unknown,
  account: unknown,
): { payoutNote: BalancePayoutNoteKind; payoutAccount: string | null } {
  const member = getMemberById(memberId);
  if (!member) throw new Error("成员不存在");
  if (member.status === "exited") throw new Error("该成员已清退");
  const kind = normalizeBalancePayoutNote(note);
  let stored: string | null = null;
  let storedAccount: string | null = null;
  if (kind === "hold") {
    stored = "hold";
  } else if (kind === "transfer") {
    const cleaned = normalizeBalancePayoutAccount(account);
    if (!cleaned) throw new Error("请填写支付宝账号或微信");
    if (cleaned.length > BALANCE_NOTE_ACCOUNT_MAX) throw new Error("账号太长");
    stored = "transfer";
    storedAccount = cleaned;
  }
  ensureDb()
    .prepare(
      `UPDATE members SET balance_note = ?, balance_note_account = ? WHERE id = ?`,
    )
    .run(stored, storedAccount, memberId);
  return {
    payoutNote: kind === "hold" || kind === "transfer" ? kind : "unset",
    payoutAccount: storedAccount,
  };
}

export function listMemberBalances(): MemberBalance[] {
  const rows = listUnsettledShareRows();
  const byMember = new Map<number, UnsettledShareRow[]>();
  for (const row of rows) {
    const list = byMember.get(row.member_id) ?? [];
    list.push(row);
    byMember.set(row.member_id, list);
  }
  const members = listMembers({ includeExited: true }).filter(
    (member) => member.status !== "exited" || byMember.has(member.id),
  );
  const paid = loadBalancePaymentSums();
  const notes = loadBalanceNotes();
  const balances = members.map((member) => {
    const sessions = consumeBalancePayments(
      member.id,
      sessionsFromShareRows(byMember.get(member.id) ?? []),
      paid,
    );
    const amount = roundMoney(
      sessions.reduce((sum, session) => sum + session.amount, 0),
    );
    const note = notes.get(member.id);
    return {
      memberId: member.id,
      memberName: member.name,
      status: member.status === "exited" ? ("exited" as const) : ("active" as const),
      amount,
      payoutNote: note?.note ?? "unset",
      payoutAccount: note?.account ?? null,
      sessions,
    };
  });
  balances.sort((a, b) => b.amount - a.amount || a.memberName.localeCompare(b.memberName, "zh"));
  return balances;
}

export function getMemberBalance(memberId: number): MemberBalance | null {
  const member = getMemberById(memberId);
  if (!member) return null;
  const found = listMemberBalances().find(
    (balance) => balance.memberId === memberId,
  );
  if (found) return found;
  const note = loadBalanceNotes().get(memberId);
  return {
    memberId: member.id,
    memberName: member.name,
    status: member.status === "exited" ? "exited" : "active",
    amount: 0,
    payoutNote: note?.note ?? "unset",
    payoutAccount: note?.account ?? null,
    sessions: [],
  };
}

function ledgerTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const text = value.trim();
  if (!text) return null;
  if (text.includes("T")) return text;
  return `${text.replace(" ", "T")}Z`;
}

export function listMemberBalanceLedger(
  memberId: number,
): MemberBalanceLedgerEntry[] {
  const database = ensureDb();
  const dividendRows = database
    .prepare(
      `SELECT l.session_id, l.share_amount,
              COALESCE(i.name, '拍品') AS item_name,
              COALESCE(s.scheduled_start, s.created_at) AS session_at
       FROM auction_item_dividend_lines l
       LEFT JOIN auction_items i ON i.id = l.item_id
       LEFT JOIN auction_sessions s ON s.id = l.session_id
       WHERE l.member_id = ?
         AND l.is_temporary = 0
         AND NOT EXISTS (
           SELECT 1 FROM member_balance_excluded_sessions x
           WHERE x.session_id = l.session_id
         )
       ORDER BY l.id ASC`,
    )
    .all(memberId) as Array<{
    session_id: number;
    share_amount: number;
    item_name: string;
    session_at: string | null;
  }>;

  const dividends = new Map<
    number,
    { at: string | null; amount: number; items: MemberBalanceItem[] }
  >();
  for (const row of dividendRows) {
    const share = roundMoney(Number(row.share_amount) || 0);
    const existing = dividends.get(row.session_id);
    if (existing) {
      existing.amount = roundMoney(existing.amount + share);
      existing.items.push({ itemName: row.item_name, shareAmount: share });
      continue;
    }
    dividends.set(row.session_id, {
      at: ledgerTime(row.session_at),
      amount: share,
      items: [{ itemName: row.item_name, shareAmount: share }],
    });
  }

  const settlements = database
    .prepare(
      `SELECT id, amount, settled_at
       FROM member_balance_settlements
       WHERE member_id = ?
       ORDER BY id ASC`,
    )
    .all(memberId) as Array<{
    id: number;
    amount: number;
    settled_at: string | null;
  }>;

  const offsets = database
    .prepare(
      `SELECT p.auction_session_id, SUM(p.amount) AS amount,
              COALESCE(s.scheduled_start, s.created_at) AS session_at
       FROM member_balance_payments p
       LEFT JOIN auction_sessions s ON s.id = p.auction_session_id
       WHERE p.member_id = ?
       GROUP BY p.auction_session_id`,
    )
    .all(memberId) as Array<{
    auction_session_id: number;
    amount: number;
    session_at: string | null;
  }>;

  const entries: MemberBalanceLedgerEntry[] = [];
  for (const [sessionId, dividend] of dividends) {
    if (dividend.amount < 0.005) continue;
    entries.push({
      id: `div:${sessionId}`,
      kind: "dividend",
      at: dividend.at,
      label: balanceSessionLabel(dividend.at),
      title: "拍卖分红转入",
      detail: null,
      amount: dividend.amount,
      items: dividend.items,
    });
  }
  for (const row of settlements) {
    const amount = roundMoney(Number(row.amount) || 0);
    if (amount < 0.005) continue;
    const at = ledgerTime(row.settled_at);
    entries.push({
      id: `settle:${row.id}`,
      kind: "settle",
      at,
      label: balanceSessionLabel(at),
      title: "结清",
      detail: null,
      amount: roundMoney(-amount),
      items: [],
    });
  }
  for (const row of offsets) {
    const amount = roundMoney(Number(row.amount) || 0);
    if (amount < 0.005) continue;
    const at = ledgerTime(row.session_at);
    entries.push({
      id: `off:${row.auction_session_id}`,
      kind: "offset",
      at,
      label: balanceSessionLabel(at),
      title: "拍卖抵扣",
      detail: null,
      amount: roundMoney(-amount),
      items: [],
    });
  }

  entries.sort((a, b) => {
    const aTime = a.at ? new Date(a.at).getTime() : 0;
    const bTime = b.at ? new Date(b.at).getTime() : 0;
    const aMs = Number.isNaN(aTime) ? 0 : aTime;
    const bMs = Number.isNaN(bTime) ? 0 : bTime;
    if (bMs !== aMs) return bMs - aMs;
    return a.title.localeCompare(b.title, "zh");
  });
  return entries;
}

export function settleMemberBalance(
  memberId: number,
  adminName: string,
): MemberBalance {
  const current = getMemberBalance(memberId);
  if (!current) throw new Error("成员不存在");
  if (current.amount < 0.005 || current.sessions.length === 0) {
    throw new Error("没有未结算的分红");
  }
  const database = ensureDb();
  const tx = database.transaction(() => {
    const info = database
      .prepare(
        `INSERT INTO member_balance_settlements (member_id, amount, admin_name)
         VALUES (?, ?, ?)`,
      )
      .run(memberId, current.amount, adminName.trim() || "管理员");
    const settlementId = Number(info.lastInsertRowid);
    const insert = database.prepare(
      `INSERT INTO member_balance_settled_sessions
       (member_id, session_id, settlement_id, amount)
       VALUES (?, ?, ?, ?)`,
    );
    for (const session of current.sessions) {
      insert.run(memberId, session.sessionId, settlementId, session.amount);
    }
  });
  try {
    tx();
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("UNIQUE") || message.includes("PRIMARY")) {
      throw new Error("已经结算过了");
    }
    throw error;
  }
  const next = getMemberBalance(memberId);
  if (!next) throw new Error("成员不存在");
  return next;
}

export function matchNamesFromText(text: string): {
  matched: Member[];
  unrecognized: string[];
} {
  return matchParticipantNames(
    text
      .split(/[\s,，、|/\\;；\n\r\t:：]+/)
      .map((t) => t.trim())
      .filter(Boolean),
    text,
  );
}

/**
 * Match OCR participant name candidates against the guild roster.
 * `names` are structured OCR results (preferred for「未入库」display);
 * `rawText` is optional extra OCR blob used only to find more roster hits.
 */
export function matchParticipantNames(
  names: string[],
  rawText = "",
): {
  matched: Member[];
  unrecognized: string[];
  hits: { ocrName: string; member: Member | null }[];
} {
  const members = listMembers();
  const paired = pairOcrNamesToMembers(names, members);
  const compactFull = `${names.join("")}${rawText}`.replace(/\s+/g, "");
  const compactLower = compactFull.toLowerCase();

  const matchedIds = new Set(paired.matched.map((m) => m.id));

  // Extra: roster names that appear inside the concatenated OCR blob.
  for (const member of members) {
    const name = member.name.replace(/\s+/g, "");
    if (name.length < 2) continue;
    if (
      compactFull.includes(name) ||
      compactLower.includes(name.toLowerCase())
    ) {
      matchedIds.add(member.id);
    }
  }

  return {
    matched: members.filter((m) => matchedIds.has(m.id)),
    unrecognized: paired.unrecognized.filter((token) => {
      return !members.some((m) => {
        if (!matchedIds.has(m.id)) return false;
        const name = m.name.replace(/\s+/g, "");
        return (
          name.includes(token) ||
          token.includes(name) ||
          isNearName(token, name)
        );
      });
    }),
    hits: paired.hits,
  };
}

/* -------------------- Leaderboard -------------------- */

type LeaderboardRow = {
  id: number;
  member_id: number;
  member_name: string;
  combat_power: number;
  profession: string | null;
  ocr_name: string;
  image_data: string | null;
  updated_at: string;
};

export function upsertLeaderboardEntry(input: {
  memberId: number;
  memberName: string;
  combatPower: number;
  ocrName: string;
  profession?: string | null;
  imageData?: string | null;
}) {
  const member = getMemberById(input.memberId);
  if (!member || member.status === "exited") {
    throw new Error("该成员已清退，无法更新排行榜");
  }
  const imageData = input.imageData ?? null;
  const hasImage = Boolean(imageData && imageData.length > 32);
  ensureDb()
    .prepare(
      `INSERT INTO leaderboard_entries
         (member_id, member_name, combat_power, profession, ocr_name, image_data, has_image, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(member_id) DO UPDATE SET
         member_name = excluded.member_name,
         combat_power = excluded.combat_power,
         profession = COALESCE(excluded.profession, leaderboard_entries.profession),
         ocr_name = excluded.ocr_name,
         image_data = excluded.image_data,
         has_image = excluded.has_image,
         updated_at = datetime('now')`,
    )
    .run(
      input.memberId,
      input.memberName,
      input.combatPower,
      input.profession ?? null,
      input.ocrName,
      imageData,
      hasImage ? 1 : 0,
    );
}

export function deleteLeaderboardEntry(memberId: number): boolean {
  const result = ensureDb()
    .prepare(`DELETE FROM leaderboard_entries WHERE member_id = ?`)
    .run(memberId);
  return result.changes > 0;
}

const LEADERBOARD_THRESHOLD_PERCENT_KEY = "leaderboard_threshold_percent";

export function getLeaderboardThresholdPercent(): number {
  const row = ensureDb()
    .prepare(`SELECT value FROM app_meta WHERE key = ?`)
    .get(LEADERBOARD_THRESHOLD_PERCENT_KEY) as { value: string } | undefined;
  if (!row) return DEFAULT_LEADERBOARD_THRESHOLD_PERCENT;
  return normalizeLeaderboardThresholdPercent(Number(row.value));
}

export function getLeaderboardThresholdRatio(): number {
  return percentToRatio(getLeaderboardThresholdPercent());
}

export function setLeaderboardThresholdPercent(percent: number): number {
  const value = normalizeLeaderboardThresholdPercent(percent);
  ensureDb()
    .prepare(
      `INSERT INTO app_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    )
    .run(LEADERBOARD_THRESHOLD_PERCENT_KEY, String(value));
  return value;
}

const GUILD_FUND_KEY = "guild_fund";
const GUILD_FUND_LEDGER_KEY = "guild_fund_ledger_v1";

function readLegacyGuildFundAmount(raw: string | undefined): {
  amount: number;
  transferredAt: string;
  createdBy: string | null;
} | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<GuildFund>;
    const amount = parseFundAmount(data.amount);
    if (amount == null || amount < 1) return null;
    const transferredAt = parseFundTransferredAt(data.updatedAt) ?? new Date().toISOString();
    const createdBy =
      typeof data.updatedBy === "string" && data.updatedBy.trim()
        ? data.updatedBy.trim()
        : null;
    return { amount, transferredAt, createdBy };
  } catch {
    const amount = parseFundAmount(raw);
    if (amount == null || amount < 1) return null;
    return {
      amount,
      transferredAt: new Date().toISOString(),
      createdBy: null,
    };
  }
}

/** Turn the old single published total into the first deposit row. */
function migrateGuildFundLedgerOnce(database: Database.Database) {
  const done = database
    .prepare(`SELECT value FROM app_meta WHERE key = ?`)
    .get(GUILD_FUND_LEDGER_KEY) as { value: string } | undefined;
  if (done) return;

  const count = database
    .prepare(`SELECT COUNT(*) as count FROM guild_fund_entries`)
    .get() as { count: number };
  if (count.count === 0) {
    const row = database
      .prepare(`SELECT value FROM app_meta WHERE key = ?`)
      .get(GUILD_FUND_KEY) as { value: string } | undefined;
    const legacy = readLegacyGuildFundAmount(row?.value);
    if (legacy) {
      database
        .prepare(
          `INSERT INTO guild_fund_entries (amount, transferred_at, created_by)
           VALUES (?, ?, ?)`,
        )
        .run(legacy.amount, legacy.transferredAt, legacy.createdBy);
    }
  }

  database
    .prepare(
      `INSERT INTO app_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    )
    .run(GUILD_FUND_LEDGER_KEY, new Date().toISOString());
}

export function getGuildFund(): GuildFund {
  const rows = ensureDb()
    .prepare(
      `SELECT id, amount, transferred_at, created_by, deleted_at, delete_note, deleted_by, kind, purpose
       FROM guild_fund_entries
       ORDER BY id DESC`,
    )
    .all() as Array<{
    id: number;
    amount: number;
    transferred_at: string;
    created_by: string | null;
    deleted_at: string | null;
    delete_note: string | null;
    deleted_by: string | null;
    kind: string | null;
    purpose: string | null;
  }>;
  const entries: GuildFundEntry[] = [];
  const outflows: GuildFundEntry[] = [];
  const deletions: GuildFundDeletion[] = [];
  for (const row of rows) {
    const kind = row.kind === "out" ? "out" : "in";
    const purpose = row.purpose?.trim() || null;
    if (row.deleted_at) {
      deletions.push({
        id: row.id,
        kind,
        amount: row.amount,
        transferredAt: row.transferred_at,
        deletedAt: row.deleted_at,
        note: row.delete_note?.trim() || "未填写备注",
        deletedBy: row.deleted_by,
        purpose,
      });
      continue;
    }
    const entry: GuildFundEntry = {
      id: row.id,
      amount: row.amount,
      transferredAt: row.transferred_at,
      createdBy: row.created_by,
      purpose,
    };
    if (kind === "out") outflows.push(entry);
    else entries.push(entry);
  }
  return sumFundEntries(entries, deletions, outflows);
}

export function addGuildFundEntry(input: {
  amount: number;
  transferredAt: string;
  createdBy: string;
  kind?: "in" | "out";
  purpose?: string | null;
}): GuildFund {
  const amount = parseFundDeposit(input.amount);
  const transferredAt = parseFundTransferredAt(input.transferredAt);
  const kind = input.kind === "out" ? "out" : "in";
  const purpose = parseFundNote(input.purpose);
  if (amount == null || !transferredAt || !purpose) {
    throw new Error(kind === "out" ? "invalid fund purpose" : "invalid fund source");
  }
  ensureDb()
    .prepare(
      `INSERT INTO guild_fund_entries
       (amount, transferred_at, created_by, kind, purpose)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(
      amount,
      transferredAt,
      input.createdBy.trim() || "管理员",
      kind,
      purpose,
    );
  return getGuildFund();
}

export function updateGuildFundEntry(input: {
  id: number;
  amount: number;
  transferredAt: string;
  purpose?: string | null;
}): GuildFund | null {
  const amount = parseFundDeposit(input.amount);
  const transferredAt = parseFundTransferredAt(input.transferredAt);
  if (!(input.id > 0) || amount == null || !transferredAt) {
    throw new Error("invalid fund entry");
  }
  const database = ensureDb();
  const existing = database
    .prepare(
      `SELECT kind, purpose FROM guild_fund_entries WHERE id = ? AND deleted_at IS NULL`,
    )
    .get(input.id) as { kind: string | null; purpose: string | null } | undefined;
  if (!existing) return null;
  const purpose = parseFundNote(input.purpose);
  if (!purpose) {
    throw new Error(
      existing.kind === "out" ? "invalid fund purpose" : "invalid fund source",
    );
  }
  const result = database
    .prepare(
      `UPDATE guild_fund_entries
       SET amount = ?, transferred_at = ?, purpose = ?
       WHERE id = ? AND deleted_at IS NULL`,
    )
    .run(amount, transferredAt, purpose, input.id);
  if (result.changes === 0) return null;
  return getGuildFund();
}

export function deleteGuildFundEntry(
  id: number,
  input: { note: string; deletedBy: string },
): GuildFund | null {
  const note = parseFundNote(input.note);
  if (!(id > 0) || !note) {
    throw new Error("invalid fund note");
  }
  const result = ensureDb()
    .prepare(
      `UPDATE guild_fund_entries
       SET deleted_at = ?, delete_note = ?, deleted_by = ?
       WHERE id = ? AND deleted_at IS NULL`,
    )
    .run(new Date().toISOString(), note, input.deletedBy.trim() || "管理员", id);
  if (result.changes === 0) return null;
  return getGuildFund();
}

const LEADERBOARD_POWER_FILTER_KEY = "leaderboard_power_filter_enabled";
const LEADERBOARD_SPOT_CHECK_MAX_POWER_KEY = "leaderboard_spot_check_max_power";
const LEADERBOARD_UPLOAD_ENABLED_KEY = "leaderboard_upload_enabled";
const LEADERBOARD_PROFESSION_THRESHOLDS_KEY =
  "leaderboard_profession_thresholds";

function readMeta(key: string): string | null {
  const row = ensureDb()
    .prepare(`SELECT value FROM app_meta WHERE key = ?`)
    .get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

function writeMeta(key: string, value: string) {
  ensureDb()
    .prepare(
      `INSERT INTO app_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    )
    .run(key, value);
}

export function getLeaderboardPowerFilterEnabled(): boolean {
  return readMeta(LEADERBOARD_POWER_FILTER_KEY) === "1";
}

export function getLeaderboardUploadEnabled(): boolean {
  const raw = readMeta(LEADERBOARD_UPLOAD_ENABLED_KEY);
  return raw == null ? true : raw === "1";
}

export function getLeaderboardProfessionThresholds(): ProfessionThresholds {
  const raw = readMeta(LEADERBOARD_PROFESSION_THRESHOLDS_KEY);
  if (!raw) return emptyProfessionThresholds();
  try {
    return parseProfessionThresholds(JSON.parse(raw));
  } catch {
    return emptyProfessionThresholds();
  }
}

export function setLeaderboardPowerSettings(input: {
  filterEnabled: boolean;
  uploadEnabled: boolean;
  professionThresholds: ProfessionThresholds;
}): {
  filterEnabled: boolean;
  uploadEnabled: boolean;
  professionThresholds: ProfessionThresholds;
} {
  const professionThresholds = parseProfessionThresholds(
    input.professionThresholds,
  );
  if (input.filterEnabled && !professionThresholdsComplete(professionThresholds)) {
    throw new Error("开启战力筛选前，请填好每个职业的战力合格线");
  }
  writeMeta(LEADERBOARD_POWER_FILTER_KEY, input.filterEnabled ? "1" : "0");
  writeMeta(LEADERBOARD_UPLOAD_ENABLED_KEY, input.uploadEnabled ? "1" : "0");
  writeMeta(
    LEADERBOARD_PROFESSION_THRESHOLDS_KEY,
    JSON.stringify(professionThresholds),
  );
  return {
    filterEnabled: input.filterEnabled,
    uploadEnabled: input.uploadEnabled,
    professionThresholds,
  };
}

export function getLeaderboardBoard(thresholdRatio?: number) {
  void thresholdRatio;
  const filterEnabled = getLeaderboardPowerFilterEnabled();
  const uploadEnabled = getLeaderboardUploadEnabled();
  const professionThresholds = getLeaderboardProfessionThresholds();
  const rows = (
    ensureDb()
      .prepare(
        `SELECT le.id, le.member_id, COALESCE(m.name, le.member_name) as member_name,
              le.combat_power, le.profession, le.ocr_name,
              le.has_image, le.updated_at, m.role as member_role
       FROM leaderboard_entries le
       LEFT JOIN members m ON m.id = le.member_id
       WHERE m.id IS NULL OR COALESCE(m.status, 'active') = 'active'
       ORDER BY le.combat_power DESC, le.updated_at ASC, le.id ASC`,
      )
      .all() as Array<{
    id: number;
    member_id: number;
    member_name: string;
    combat_power: number;
    profession: string | null;
    ocr_name: string;
    has_image: number | null;
    updated_at: string;
    member_role: MemberRole | null;
  }>
  ).filter((row) => !isInternalAccountName(row.member_name));

  const count = rows.length;
  const average =
    count === 0
      ? 0
      : rows.reduce((sum, row) => sum + row.combat_power, 0) / count;

  const entries = rows.map((row, index) => {
    const profession = row.profession ?? null;
    const qualified = meetsProfessionPowerLine({
      filterEnabled,
      profession,
      combatPower: row.combat_power,
      thresholds: professionThresholds,
    });
    return {
      id: row.id,
      memberId: row.member_id,
      memberName: row.member_name,
      combatPower: row.combat_power,
      profession,
      ocrName: row.ocr_name,
      hasImage: Boolean(row.has_image),
      role: (row.member_role || "normal") as MemberRole,
      updatedAt: row.updated_at,
      rank: index + 1,
      belowThreshold: filterEnabled && !qualified,
    };
  });

  const listed = new Set(entries.map((entry) => entry.memberId));
  const missing = listMembers()
    .filter(
      (member) =>
        !listed.has(member.id) && !isInternalAccountName(member.name),
    )
    .map((member) => ({ memberId: member.id, memberName: member.name }));

  const spotChecks = readSpotCheckMap();
  const marked = entries.map((entry) => {
    const check = spotChecks.get(entry.memberId);
    return {
      ...entry,
      spotCheckSelected: check?.status === "selected",
      spotCheckPassedOn:
        check?.status === "passed" ? check.passedOn : null,
    };
  });
  const spotCap = readSpotCheckMaxPower();
  const spotCheck = summarizeSpotChecks(
    spotCap == null
      ? marked
      : marked.filter((entry) => entry.combatPower <= spotCap),
  );

  return {
    entries: marked,
    missing,
    spotCheck,
    stats: {
      count,
      average: Math.round(average * 10) / 10,
      threshold: 0,
      thresholdRatio: 0,
      filterEnabled,
      uploadEnabled,
      professionThresholds,
    },
  };
}

function beijingDateNow() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function readSpotCheckMaxPower(): number | null {
  const raw = readMeta(LEADERBOARD_SPOT_CHECK_MAX_POWER_KEY);
  if (raw == null || raw === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function writeSpotCheckMaxPower(maxPower: number | null) {
  writeMeta(
    LEADERBOARD_SPOT_CHECK_MAX_POWER_KEY,
    maxPower == null ? "" : String(maxPower),
  );
}

function listActiveLeaderboardMemberIds(maxPower?: number | null): number[] {
  const rows = ensureDb()
    .prepare(
      `SELECT le.member_id, le.combat_power
       FROM leaderboard_entries le
       LEFT JOIN members m ON m.id = le.member_id
       WHERE m.id IS NULL OR COALESCE(m.status, 'active') = 'active'`,
    )
    .all() as Array<{ member_id: number; combat_power: number }>;
  return rows
    .filter(
      (row) =>
        maxPower == null ||
        (Number.isFinite(row.combat_power) && row.combat_power <= maxPower),
    )
    .map((row) => row.member_id)
    .filter((id) => {
      const member = getMemberById(id);
      return !member || !isInternalAccountName(member.name);
    });
}

function readSpotCheckMap() {
  pruneSpotChecks();
  const rows = ensureDb()
    .prepare(
      `SELECT member_id, status, passed_on FROM leaderboard_spot_checks`,
    )
    .all() as Array<{
    member_id: number;
    status: string;
    passed_on: string | null;
  }>;
  return new Map(
    rows.map((row) => [
      row.member_id,
      { status: row.status, passedOn: row.passed_on },
    ]),
  );
}

function pruneSpotChecks() {
  const ids = listActiveLeaderboardMemberIds();
  const db = ensureDb();
  if (ids.length === 0) {
    db.prepare(`DELETE FROM leaderboard_spot_checks`).run();
    return;
  }
  const placeholders = ids.map(() => "?").join(", ");
  db.prepare(
    `DELETE FROM leaderboard_spot_checks WHERE member_id NOT IN (${placeholders})`,
  ).run(...ids);
  finishSpotCheckRoundIfComplete();
}

function finishSpotCheckRoundIfComplete(
  ids = listActiveLeaderboardMemberIds(readSpotCheckMaxPower()),
) {
  if (ids.length === 0) return false;
  const db = ensureDb();
  const selected = db
    .prepare(
      `SELECT COUNT(*) as count FROM leaderboard_spot_checks WHERE status = 'selected'`,
    )
    .get() as { count: number };
  if (selected.count > 0) return false;
  const placeholders = ids.map(() => "?").join(", ");
  const passed = db
    .prepare(
      `SELECT COUNT(*) as count FROM leaderboard_spot_checks
       WHERE status = 'passed' AND member_id IN (${placeholders})`,
    )
    .get(...ids) as { count: number };
  if (passed.count < ids.length) return false;
  db.prepare(`DELETE FROM leaderboard_spot_checks`).run();
  writeSpotCheckMaxPower(null);
  return true;
}

function summarizeSpotChecks(
  entries: Array<{
    memberId: number;
    memberName: string;
    combatPower: number;
    rank: number;
    spotCheckSelected?: boolean;
    spotCheckPassedOn?: string | null;
  }>,
) {
  const selected = entries
    .filter((entry) => entry.spotCheckSelected)
    .map((entry) => ({
      memberId: entry.memberId,
      memberName: entry.memberName,
      combatPower: entry.combatPower,
      rank: entry.rank,
    }));
  const passedCount = entries.filter((entry) => entry.spotCheckPassedOn).length;
  return {
    selected,
    passedCount,
    remainingCount: entries.length - passedCount - selected.length,
    total: entries.length,
  };
}

function pickRandomIds(ids: number[], count: number) {
  const pool = [...ids];
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    const swap = pool[i];
    pool[i] = pool[j];
    pool[j] = swap;
  }
  return pool.slice(0, count);
}

export function drawLeaderboardSpotCheck(
  count: number,
  maxPower?: number | null,
) {
  const wanted = Math.floor(count);
  if (!Number.isFinite(wanted) || wanted < 1) {
    throw new Error("请填写要抽查的人数");
  }
  const cap =
    maxPower == null || maxPower === ("" as unknown)
      ? null
      : Number(maxPower);
  if (cap != null && (!Number.isFinite(cap) || cap <= 0)) {
    throw new Error("战力上限要填大于 0 的数字");
  }
  writeSpotCheckMaxPower(cap);
  pruneSpotChecks();
  const db = ensureDb();
  const active = db
    .prepare(
      `SELECT COUNT(*) as count FROM leaderboard_spot_checks WHERE status = 'selected'`,
    )
    .get() as { count: number };
  if (active.count > 0) {
    throw new Error("请先把当前抽中的人点抽查完毕");
  }
  const ids = listActiveLeaderboardMemberIds(cap);
  if (ids.length === 0) {
    throw new Error(
      cap == null ? "还没有人上榜，无法抽查" : "没有战力在这个数及以下的人",
    );
  }
  const passed = new Set(
    (
      db
        .prepare(
          `SELECT member_id FROM leaderboard_spot_checks WHERE status = 'passed'`,
        )
        .all() as Array<{ member_id: number }>
    ).map((row) => row.member_id),
  );
  let eligible = ids.filter((id) => !passed.has(id));
  if (eligible.length === 0) {
    db.prepare(`DELETE FROM leaderboard_spot_checks`).run();
    eligible = ids;
  }
  const picked = pickRandomIds(eligible, Math.min(wanted, eligible.length));
  const insert = db.prepare(
    `INSERT INTO leaderboard_spot_checks (member_id, status, passed_on, selected_at)
     VALUES (?, 'selected', NULL, ?)`,
  );
  const selectedAt = new Date().toISOString();
  const tx = db.transaction(() => {
    for (const memberId of picked) insert.run(memberId, selectedAt);
  });
  tx();
  return getLeaderboardBoard();
}

export function completeLeaderboardSpotCheck(memberId: number) {
  pruneSpotChecks();
  const db = ensureDb();
  const row = db
    .prepare(
      `SELECT status FROM leaderboard_spot_checks WHERE member_id = ?`,
    )
    .get(memberId) as { status: string } | undefined;
  if (!row || row.status !== "selected") {
    throw new Error("这个人当前不在抽查名单里");
  }
  db.prepare(
    `UPDATE leaderboard_spot_checks
     SET status = 'passed', passed_on = ?
     WHERE member_id = ?`,
  ).run(beijingDateNow(), memberId);
  const roundFinished = finishSpotCheckRoundIfComplete();
  return { board: getLeaderboardBoard(), roundFinished };
}

export function getLeaderboardImage(memberId: number): string | null {
  const row = ensureDb()
    .prepare(
      `SELECT image_data FROM leaderboard_entries WHERE member_id = ?`,
    )
    .get(memberId) as { image_data: string | null } | undefined;
  return row?.image_data ?? null;
}

/* -------------------- Boss Timer -------------------- */

export const BOSS_VOTE_NEED_DEFAULT = 3;
export const BOSS_VOTE_NEED_MIN = 1;
export const BOSS_VOTE_NEED_MAX = 5;
/** @deprecated Use getBossVoteNeed() — kept for import compatibility. */
export const BOSS_VOTE_NEED = BOSS_VOTE_NEED_DEFAULT;
export const BOSS_VOTE_WINDOW_SECONDS = 10;
export const BOSS_PRESENCE_TTL_SECONDS = 45;

const BOSS_VOTE_NEED_KEY = "boss_vote_need";

function clampBossVoteNeed(n: number) {
  if (!Number.isFinite(n)) return BOSS_VOTE_NEED_DEFAULT;
  return Math.min(
    BOSS_VOTE_NEED_MAX,
    Math.max(BOSS_VOTE_NEED_MIN, Math.round(n)),
  );
}

export function getBossVoteNeed(): number {
  const row = ensureDb()
    .prepare(`SELECT value FROM app_meta WHERE key = ?`)
    .get(BOSS_VOTE_NEED_KEY) as { value: string } | undefined;
  if (!row) return BOSS_VOTE_NEED_DEFAULT;
  return clampBossVoteNeed(Number(row.value));
}

export function setBossVoteNeed(n: number): number {
  const value = clampBossVoteNeed(n);
  ensureDb()
    .prepare(
      `INSERT INTO app_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    )
    .run(BOSS_VOTE_NEED_KEY, String(value));
  return value;
}

type BossRow = {
  id: number;
  name: string;
  color: string;
  spawn_rate: number;
  interval_hours: number;
  miss_grace_minutes?: number;
  last_kill_at: string | null;
  next_spawn_at: string | null;
  drops_note: string | null;
  drops_image: string | null;
  /** Present on lite queries that omit drops_image blob */
  has_drops_image?: number | boolean;
  sort_order: number;
  enabled: number;
};

type RoundRow = {
  id: number;
  boss_id: number;
  vote_type: "killed" | "not_spawned";
  status: "open" | "passed" | "expired";
  started_at: string;
  expires_at: string;
  resolved_at: string | null;
  source?: string | null;
  admin_name?: string | null;
};

function voteTypeLabel(voteType: "killed" | "not_spawned") {
  return voteType === "killed" ? "已击杀" : "未刷新";
}

function formatVoterNames(roundId: number) {
  const names = getRoundVotes(roundId).map((v) => v.member_name);
  return names.length ? names.join("、") : "未知";
}

let expireOpenRoundsGuard = false;

function remainingFrom(iso: string | null): number | null {
  if (!iso) return null;
  return Math.max(0, Math.floor((new Date(iso).getTime() - Date.now()) / 1000));
}

function expireOpenRounds(database: Database.Database = ensureDb()) {
  if (expireOpenRoundsGuard) return;
  expireOpenRoundsGuard = true;
  try {
    const now = new Date().toISOString();
    const expiring = database
      .prepare(
        `SELECT r.id, r.boss_id, r.vote_type, b.name as boss_name,
                (SELECT COUNT(*) FROM boss_votes v WHERE v.round_id = r.id) as vote_count
         FROM boss_vote_rounds r
         JOIN bosses b ON b.id = r.boss_id
         WHERE r.status = 'open' AND r.expires_at <= ?`,
      )
      .all(now) as Array<{
      id: number;
      boss_id: number;
      vote_type: "killed" | "not_spawned";
      boss_name: string;
      vote_count: number;
    }>;

    for (const row of expiring) {
      const label = voteTypeLabel(row.vote_type);
      if (row.vote_count >= 1) {
        database
          .prepare(
            `UPDATE boss_vote_rounds
             SET status = 'passed', resolved_at = ?
             WHERE id = ? AND status = 'open'`,
          )
          .run(now, row.id);
        applyPassedVote(row.boss_id, row.vote_type);
        addBossChatSystem(
          `「${row.boss_name}」投票「${label}」已生效（${formatVoterNames(row.id)}，10秒无人反对）`,
        );
      } else {
        database
          .prepare(
            `UPDATE boss_vote_rounds
             SET status = 'expired', resolved_at = ?
             WHERE id = ? AND status = 'open'`,
          )
          .run(now, row.id);
        addBossChatSystem(
          `「${row.boss_name}」投票「${label}」超时未通过（0人同意）`,
        );
      }
    }
  } finally {
    expireOpenRoundsGuard = false;
  }
}

function getRoundVotes(roundId: number) {
  return ensureDb()
    .prepare(
      `SELECT member_id, member_name, created_at
       FROM boss_votes WHERE round_id = ? ORDER BY id ASC`,
    )
    .all(roundId) as Array<{
    member_id: number;
    member_name: string;
    created_at: string;
  }>;
}

function toRound(row: RoundRow): import("./types").BossVoteRound {
  const votes = getRoundVotes(row.id).map((v) => ({
    memberId: v.member_id,
    memberName: v.member_name,
    createdAt: v.created_at,
  }));
  return {
    id: row.id,
    bossId: row.boss_id,
    voteType: row.vote_type,
    status: row.status,
    startedAt: row.started_at,
    expiresAt: row.expires_at,
    resolvedAt: row.resolved_at,
    votes,
    voteCount: votes.length,
    remainingSeconds: remainingFrom(row.expires_at) ?? 0,
  };
}

function getOpenRoundForBoss(bossId: number) {
  expireOpenRounds();
  const row = ensureDb()
    .prepare(
      `SELECT * FROM boss_vote_rounds
       WHERE boss_id = ? AND status = 'open'
       ORDER BY id DESC LIMIT 1`,
    )
    .get(bossId) as RoundRow | undefined;
  return row ? toRound(row) : null;
}

function toBoss(
  row: BossRow,
  opts?: { includeImage?: boolean },
): import("./types").Boss {
  const includeImage = opts?.includeImage !== false;
  const hasDropsImage = includeImage
    ? Boolean(row.drops_image)
    : Boolean(row.has_drops_image ?? row.drops_image);
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    spawnRate: row.spawn_rate,
    intervalHours: row.interval_hours,
    missGraceMinutes: row.miss_grace_minutes ?? 10,
    lastKillAt: row.last_kill_at,
    nextSpawnAt: row.next_spawn_at,
    dropsNote: row.drops_note,
    dropsImage: includeImage ? (row.drops_image ?? null) : null,
    hasDropsImage,
    sortOrder: row.sort_order,
    enabled: Boolean(row.enabled),
    remainingSeconds: remainingFrom(row.next_spawn_at),
    activeRound: getOpenRoundForBoss(row.id),
    lastMark: getLastMarkForBoss(row.id),
  };
}

function getLastMarkForBoss(bossId: number): import("./types").BossLastMark | null {
  const row = ensureDb()
    .prepare(
      `SELECT * FROM boss_vote_rounds
       WHERE boss_id = ? AND status = 'passed'
       ORDER BY id DESC LIMIT 1`,
    )
    .get(bossId) as RoundRow | undefined;
  if (!row) return null;
  const source = row.source === "admin" ? "admin" : "vote";
  const votes = getRoundVotes(row.id);
  if (source === "admin") {
    return {
      voteType: null,
      at: row.resolved_at || row.started_at,
      members: [],
      source: "admin",
      adminName: row.admin_name || "管理员",
    };
  }
  if (!votes.length) return null;
  return {
    voteType: row.vote_type,
    at: row.resolved_at || row.started_at,
    members: votes.map((v) => ({
      memberId: v.member_id,
      memberName: v.member_name,
    })),
    source: "vote",
  };
}

const BOSS_LITE_SELECT = `
  id, name, color, spawn_rate, interval_hours, miss_grace_minutes, last_kill_at, next_spawn_at,
  drops_note, NULL as drops_image,
  CASE WHEN drops_image IS NOT NULL AND drops_image != '' THEN 1 ELSE 0 END as has_drops_image,
  sort_order, enabled
`;

export function listBosses(
  includeDisabled = false,
  opts?: { includeImages?: boolean },
) {
  expireOpenRounds();
  autoMarkMissedSpawns();
  const includeImages = opts?.includeImages === true;
  const select = includeImages ? "*" : BOSS_LITE_SELECT;
  const rows = ensureDb()
    .prepare(
      includeDisabled
        ? `SELECT ${select} FROM bosses ORDER BY sort_order ASC, id ASC`
        : `SELECT ${select} FROM bosses WHERE enabled = 1 ORDER BY sort_order ASC, id ASC`,
    )
    .all() as BossRow[];
  return rows.map((row) => toBoss(row, { includeImage: includeImages }));
}

export function getBossById(id: number) {
  const row = ensureDb()
    .prepare(`SELECT * FROM bosses WHERE id = ?`)
    .get(id) as BossRow | undefined;
  return row ? toBoss(row) : null;
}

export function createBoss(input: {
  name: string;
  color?: string;
  spawnRate?: number;
  intervalHours?: number;
  missGraceMinutes?: number;
  dropsNote?: string;
  dropsImage?: string | null;
}) {
  const maxOrder = ensureDb()
    .prepare(`SELECT COALESCE(MAX(sort_order), -1) as m FROM bosses`)
    .get() as { m: number };
  const result = ensureDb()
    .prepare(
      `INSERT INTO bosses (name, color, spawn_rate, interval_hours, miss_grace_minutes, drops_note, drops_image, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.name.trim(),
      input.color || "#c084fc",
      input.spawnRate ?? 50,
      input.intervalHours ?? 6,
      normalizeMissGrace(input.missGraceMinutes),
      input.dropsNote ?? null,
      input.dropsImage ?? null,
      maxOrder.m + 1,
    );
  return getBossById(Number(result.lastInsertRowid))!;
}

export function updateBoss(
  id: number,
  data: Partial<{
    name: string;
    color: string;
    spawnRate: number;
    intervalHours: number;
    missGraceMinutes: number;
    dropsNote: string | null;
    dropsImage: string | null;
    enabled: boolean;
    lastKillAt: string | null;
    nextSpawnAt: string | null;
  }>,
  opts?: { adminName?: string },
) {
  const current = ensureDb()
    .prepare(`SELECT * FROM bosses WHERE id = ?`)
    .get(id) as BossRow | undefined;
  if (!current) return null;

  const timerChanged =
    (data.lastKillAt !== undefined && data.lastKillAt !== current.last_kill_at) ||
    (data.nextSpawnAt !== undefined &&
      data.nextSpawnAt !== current.next_spawn_at);

  ensureDb()
    .prepare(
      `UPDATE bosses SET
         name = ?, color = ?, spawn_rate = ?, interval_hours = ?,
         miss_grace_minutes = ?,
         drops_note = ?, drops_image = ?, enabled = ?, last_kill_at = ?, next_spawn_at = ?
       WHERE id = ?`,
    )
    .run(
      data.name?.trim() ?? current.name,
      data.color ?? current.color,
      data.spawnRate ?? current.spawn_rate,
      data.intervalHours ?? current.interval_hours,
      data.missGraceMinutes === undefined
        ? (current.miss_grace_minutes ?? 10)
        : normalizeMissGrace(data.missGraceMinutes),
      data.dropsNote === undefined ? current.drops_note : data.dropsNote,
      data.dropsImage === undefined
        ? current.drops_image
        : data.dropsImage,
      data.enabled === undefined ? current.enabled : data.enabled ? 1 : 0,
      data.lastKillAt === undefined ? current.last_kill_at : data.lastKillAt,
      data.nextSpawnAt === undefined ? current.next_spawn_at : data.nextSpawnAt,
      id,
    );

  if (timerChanged && opts?.adminName) {
    recordAdminTimerMaintenance(id, current.name, opts.adminName);
  }
  return getBossById(id);
}

function recordAdminTimerMaintenance(
  bossId: number,
  bossName: string,
  adminName: string,
) {
  const database = ensureDb();
  const nowIso = new Date().toISOString();
  database
    .prepare(
      `UPDATE boss_vote_rounds
       SET status = 'expired', resolved_at = ?
       WHERE boss_id = ? AND status = 'open'`,
    )
    .run(nowIso, bossId);
  database
    .prepare(
      `INSERT INTO boss_vote_rounds
         (boss_id, vote_type, status, started_at, expires_at, resolved_at, source, admin_name)
       VALUES (?, 'killed', 'passed', ?, ?, ?, 'admin', ?)`,
    )
    .run(bossId, nowIso, nowIso, nowIso, adminName);
  addBossChatSystem(
    `「${bossName}」管理员维护了计时（${adminName}）`,
  );
}

export function deleteBoss(id: number) {
  const database = ensureDb();
  database.prepare(`DELETE FROM boss_votes WHERE boss_id = ?`).run(id);
  database.prepare(`DELETE FROM boss_vote_rounds WHERE boss_id = ?`).run(id);
  const result = database.prepare(`DELETE FROM bosses WHERE id = ?`).run(id);
  return result.changes > 0;
}

function normalizeMissGrace(value: number | undefined) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 10;
  return Math.min(10080, Math.max(1, Math.round(n)));
}

const AUTO_MISS_NAME = "自动记录未刷新";
let autoMissGuard = false;

function formatBossClock(iso: string) {
  return new Date(iso).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** Past the grace window with no click: mark 未刷新 from the due time. */
function autoMarkMissedSpawns(database: Database.Database = ensureDb()) {
  if (autoMissGuard) return;
  autoMissGuard = true;
  try {
    const nowMs = Date.now();
    const rows = database
      .prepare(
        `SELECT id, name, interval_hours, next_spawn_at, miss_grace_minutes
         FROM bosses
         WHERE enabled = 1 AND next_spawn_at IS NOT NULL`,
      )
      .all() as Array<{
      id: number;
      name: string;
      interval_hours: number;
      next_spawn_at: string;
      miss_grace_minutes: number | null;
    }>;
    const openRound = database.prepare(
      `SELECT id FROM boss_vote_rounds
       WHERE boss_id = ? AND status = 'open' LIMIT 1`,
    );
    for (const row of rows) {
      if (openRound.get(row.id)) continue;
      const grace = row.miss_grace_minutes ?? 10;
      const nextIso = advanceMissedSpawn(
        row.next_spawn_at,
        row.interval_hours,
        grace,
        nowMs,
      );
      if (!nextIso || nextIso === row.next_spawn_at) continue;
      const nowIso = new Date(nowMs).toISOString();
      const marked = database.transaction(() => {
        if (openRound.get(row.id)) return false;
        const updated = database
          .prepare(
            `UPDATE bosses SET next_spawn_at = ?
             WHERE id = ? AND next_spawn_at = ? AND enabled = 1`,
          )
          .run(nextIso, row.id, row.next_spawn_at);
        if (updated.changes < 1) return false;
        const round = database
          .prepare(
            `INSERT INTO boss_vote_rounds
               (boss_id, vote_type, status, started_at, expires_at, resolved_at, source)
             VALUES (?, 'not_spawned', 'passed', ?, ?, ?, 'vote')`,
          )
          .run(row.id, nowIso, nowIso, nowIso);
        database
          .prepare(
            `INSERT INTO boss_votes
               (round_id, boss_id, vote_type, member_id, member_name, created_at)
             VALUES (?, ?, 'not_spawned', 0, ?, ?)`,
          )
          .run(Number(round.lastInsertRowid), row.id, AUTO_MISS_NAME, nowIso);
        return true;
      })();
      if (!marked) continue;
      addBossChatSystem(
        `「${row.name}」倒计时结束后 ${grace} 分钟无人点击，已自动记为未刷新，下次 ${formatBossClock(nextIso)}（${AUTO_MISS_NAME}）`,
      );
    }
  } finally {
    autoMissGuard = false;
  }
}

function applyPassedVote(bossId: number, voteType: "killed" | "not_spawned") {
  const boss = getBossById(bossId);
  if (!boss) return;
  if (voteType === "killed") {
    const computed = computeTimerFromNow(boss.intervalHours, "killed");
    updateBoss(bossId, {
      lastKillAt: computed.lastKillAt ?? null,
      nextSpawnAt: computed.nextSpawnAt,
    });
    return;
  }
  const computed = computeTimerFromNow(
    boss.intervalHours,
    "not_spawned",
    Date.now(),
    boss.nextSpawnAt,
  );
  updateBoss(bossId, {
    nextSpawnAt: computed.nextSpawnAt,
  });
}

export function castBossVote(input: {
  bossId: number;
  voteType: "killed" | "not_spawned";
  memberId: number;
  memberName: string;
}) {
  const boss = getBossById(input.bossId);
  if (!boss || !boss.enabled) throw new Error("BOSS 不存在或已停用");

  const database = ensureDb();
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(
    Date.now() + BOSS_VOTE_WINDOW_SECONDS * 1000,
  ).toISOString();
  const voteNeed = getBossVoteNeed();
  const label = voteTypeLabel(input.voteType);

  const result = database.transaction(() => {
    expireOpenRounds(database);

    let roundRow = database
      .prepare(
        `SELECT * FROM boss_vote_rounds
         WHERE boss_id = ? AND status = 'open'
         ORDER BY id DESC LIMIT 1`,
      )
      .get(input.bossId) as RoundRow | undefined;

    if (roundRow && roundRow.vote_type !== input.voteType) {
      const oldLabel = voteTypeLabel(roundRow.vote_type);
      database
        .prepare(
          `UPDATE boss_vote_rounds
           SET status = 'expired', resolved_at = ?
           WHERE id = ? AND status = 'open'`,
        )
        .run(nowIso, roundRow.id);
      addBossChatSystem(
        `「${boss.name}」${input.memberName} 反对「${oldLabel}」，投票已取消`,
      );
      roundRow = undefined;
    }

    if (!roundRow) {
      const inserted = database
        .prepare(
          `INSERT INTO boss_vote_rounds
             (boss_id, vote_type, status, started_at, expires_at, source)
           VALUES (?, ?, 'open', ?, ?, 'vote')`,
        )
        .run(input.bossId, input.voteType, nowIso, expiresAt);
      roundRow = database
        .prepare(`SELECT * FROM boss_vote_rounds WHERE id = ?`)
        .get(Number(inserted.lastInsertRowid)) as RoundRow;
    }

    try {
      database
        .prepare(
          `INSERT INTO boss_votes (round_id, boss_id, vote_type, member_id, member_name, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          roundRow.id,
          input.bossId,
          input.voteType,
          input.memberId,
          input.memberName,
          nowIso,
        );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/UNIQUE/i.test(message)) {
        throw new Error("你已在本轮投过票");
      }
      throw err;
    }

    const voteCount = (
      database
        .prepare(`SELECT COUNT(*) as count FROM boss_votes WHERE round_id = ?`)
        .get(roundRow.id) as { count: number }
    ).count;
    const names = formatVoterNames(roundRow.id);

    if (voteCount >= voteNeed) {
      database
        .prepare(
          `UPDATE boss_vote_rounds
           SET status = 'passed', resolved_at = ?
           WHERE id = ? AND status = 'open'`,
        )
        .run(nowIso, roundRow.id);
      applyPassedVote(input.bossId, input.voteType);
      addBossChatSystem(
        `「${boss.name}」投票「${label}」成功生效（${names}）`,
      );
      return { passed: true as const, voteCount };
    }

    addBossChatSystem(
      `「${boss.name}」${input.memberName} 投票「${label}」（${voteCount}/${voteNeed}，${BOSS_VOTE_WINDOW_SECONDS}秒内无人反对即生效）`,
    );
    return { passed: false as const, voteCount };
  })();

  const updated = getBossById(input.bossId)!;
  return {
    round: updated.activeRound,
    passed: result.passed,
    voteCount: result.voteCount,
    boss: updated,
  };
}

export function touchBossPresence(memberId: number, memberName: string) {
  ensureDb()
    .prepare(
      `INSERT INTO boss_presence (member_id, member_name, last_seen_at)
       VALUES (?, ?, ?)
       ON CONFLICT(member_id) DO UPDATE SET
         member_name = excluded.member_name,
         last_seen_at = excluded.last_seen_at`,
    )
    .run(memberId, memberName, new Date().toISOString());
}

export function getBossOnlineCount() {
  const cutoff = new Date(
    Date.now() - BOSS_PRESENCE_TTL_SECONDS * 1000,
  ).toISOString();
  const row = ensureDb()
    .prepare(
      `SELECT COUNT(*) as count FROM boss_presence WHERE last_seen_at >= ?`,
    )
    .get(cutoff) as { count: number };
  return row.count;
}

export function listBossChat(limit = 30) {
  const rows = ensureDb()
    .prepare(
      `SELECT * FROM boss_chat ORDER BY id DESC LIMIT ?`,
    )
    .all(limit) as Array<{
    id: number;
    member_id: number | null;
    member_name: string;
    message: string;
    created_at: string;
  }>;
  return rows
    .map((r) => ({
      id: r.id,
      memberId: r.member_id,
      memberName: r.member_name,
      message: r.message,
      createdAt: r.created_at,
    }))
    .reverse();
}

export function addBossChat(input: {
  memberId: number | null;
  memberName: string;
  message: string;
}) {
  const text = input.message.trim().slice(0, 200);
  if (!text) throw new Error("消息不能为空");
  const result = ensureDb()
    .prepare(
      `INSERT INTO boss_chat (member_id, member_name, message) VALUES (?, ?, ?)`,
    )
    .run(input.memberId, input.memberName, text);
  return listBossChat().find((m) => m.id === Number(result.lastInsertRowid))!;
}

function addBossChatSystem(message: string) {
  ensureDb()
    .prepare(
      `INSERT INTO boss_chat (member_id, member_name, message) VALUES (NULL, '系统', ?)`,
    )
    .run(message);
}

export function getBossRoomState(opts?: { includeImages?: boolean }) {
  expireOpenRounds();
  const bosses = listBosses(false, {
    includeImages: opts?.includeImages === true,
  });
  // Soonest refresh first; unset timers last
  bosses.sort((a, b) => {
    const ra = a.remainingSeconds;
    const rb = b.remainingSeconds;
    if (ra == null && rb == null) return a.sortOrder - b.sortOrder || a.id - b.id;
    if (ra == null) return 1;
    if (rb == null) return -1;
    if (ra !== rb) return ra - rb;
    return a.sortOrder - b.sortOrder || a.id - b.id;
  });
  return {
    bosses,
    onlineCount: getBossOnlineCount(),
    chat: listBossChat(40),
    serverNow: new Date().toISOString(),
    voteNeed: getBossVoteNeed(),
    voteWindowSeconds: BOSS_VOTE_WINDOW_SECONDS,
  };
}

/** Drops payload for on-demand lightbox (avoids shipping images on every poll). */
export function getBossDrops(id: number) {
  const row = ensureDb()
    .prepare(
      `SELECT id, name, drops_note, drops_image FROM bosses WHERE id = ?`,
    )
    .get(id) as
    | {
        id: number;
        name: string;
        drops_note: string | null;
        drops_image: string | null;
      }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    dropsNote: row.drops_note,
    dropsImage: row.drops_image,
  };
}


