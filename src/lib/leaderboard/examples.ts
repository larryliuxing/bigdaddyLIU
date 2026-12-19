import fs from "node:fs";
import path from "node:path";
import { sanitizeAuctionItemImage } from "@/lib/auction/itemImage";

export type LeaderboardExampleKind = "power" | "name";

const DATA_DIR = path.join(process.cwd(), "data");

function examplePath(kind: LeaderboardExampleKind) {
  return path.join(DATA_DIR, `leaderboard-ocr-${kind}.jpg`);
}

export function isLeaderboardExampleKind(
  value: unknown,
): value is LeaderboardExampleKind {
  return value === "power" || value === "name";
}

export function leaderboardExampleExists(kind: LeaderboardExampleKind) {
  try {
    return fs.statSync(examplePath(kind)).size > 32;
  } catch {
    return false;
  }
}

export function readLeaderboardExample(kind: LeaderboardExampleKind) {
  try {
    const buf = fs.readFileSync(examplePath(kind));
    if (buf.length < 32) return null;
    return buf;
  } catch {
    return null;
  }
}

export function saveLeaderboardExample(
  kind: LeaderboardExampleKind,
  imageData: unknown,
) {
  const clean = sanitizeAuctionItemImage(imageData);
  if (!clean) return false;
  const comma = clean.indexOf(",");
  if (comma < 0) return false;
  const bytes = Buffer.from(clean.slice(comma + 1), "base64");
  if (bytes.length < 32) return false;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(examplePath(kind), bytes);
  return true;
}

export function leaderboardExampleStatus() {
  return {
    power: leaderboardExampleExists("power"),
    name: leaderboardExampleExists("name"),
  };
}
