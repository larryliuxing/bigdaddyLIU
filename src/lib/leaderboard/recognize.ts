"use client";

import { prewarmPaddleOcr, recognizeWithPaddle } from "@/lib/ocr/client";
import {
  buildNameClickCrops,
  buildPowerClickCrops,
  buildPowerClickPreview,
  cropNameRectForOcr,
  cropPowerRectForOcr,
} from "./preprocess";
import type { RatioRect } from "./regions";
import {
  extractClickedCombatPower,
  extractDetectedName,
} from "./parse";

export type PowerOcrResult = {
  ok: boolean;
  combatPower: number | null;
  powerTop: number | null;
  powerTopText: string;
  text: string;
  previewDataUrl: string;
  error?: string;
};

export type NameOcrResult = {
  nameText: string;
  previewDataUrl: string;
};

/** Warm the local PaddleOCR service when the upload panel opens. */
export function prewarmLeaderboardOcr() {
  prewarmPaddleOcr();
}

function uniqueJoin(chunks: string[]) {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const chunk of chunks) {
    const key = chunk.replace(/\s+/g, "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(chunk);
  }
  return merged.join("\n");
}

function uniqueJoinName(chunks: string[]) {
  const cleaned = chunks
    .map((c) =>
      c
        .normalize("NFKC")
        .replace(/\+\d+/g, " ")
        .replace(/[0-9]+/g, " ")
        .replace(/[、·•．.･]/g, "丶")
        .replace(/[^\u4e00-\u9fffA-Za-z丶\s]/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);

  cleaned.sort((a, b) => {
    const ca = (a.match(/[\u4e00-\u9fff]/g) || []).length;
    const cb = (b.match(/[\u4e00-\u9fff]/g) || []).length;
    return cb - ca;
  });

  return uniqueJoin(cleaned);
}

/**
 * OCR combat power from a user click on the number.
 * Only accepts 4–6 digit values.
 */
export async function recognizePowerAtClick(
  image: File | Blob | string,
  xRatio: number,
  yRatio: number,
): Promise<PowerOcrResult> {
  const [crops, previewDataUrl] = await Promise.all([
    buildPowerClickCrops(image, xRatio, yRatio),
    buildPowerClickPreview(image, xRatio, yRatio),
  ]);

  const result = await recognizeWithPaddle(crops, "leaderboard_power");
  const text = uniqueJoin([result.text, ...result.lines]);
  const combatPower = extractClickedCombatPower(text);
  if (combatPower == null) {
    return {
      ok: false,
      combatPower: null,
      powerTop: null,
      powerTopText: text,
      text,
      previewDataUrl,
      error: "未识别到 4–6 位战力数字，请对准战斗力数字再点一次",
    };
  }

  return {
    ok: true,
    combatPower,
    powerTop: combatPower,
    powerTopText: text,
    text,
    previewDataUrl,
  };
}

/**
 * Drag-box combat power. The light digits are cropped once and read once.
 * The recognizer sees a single line, so the big detector stays off.
 */
export async function recognizePowerInRect(
  image: File | Blob | string,
  rect: RatioRect,
): Promise<PowerOcrResult> {
  const previewDataUrl = await cropPowerRectForOcr(image, rect);
  const result = await recognizeWithPaddle(
    [previewDataUrl],
    "leaderboard_power",
  );
  const text = uniqueJoin([result.text, ...result.lines]);
  const combatPower = extractClickedCombatPower(text);
  if (combatPower == null) {
    return {
      ok: false,
      combatPower: null,
      powerTop: null,
      powerTopText: text,
      text,
      previewDataUrl,
      error: "未识别到 4–6 位战力数字，请把框套在战斗力数字上再框一次",
    };
  }
  return {
    ok: true,
    combatPower,
    powerTop: combatPower,
    powerTopText: text,
    text,
    previewDataUrl,
  };
}

function nameTextFrom(chunks: string[]) {
  return uniqueJoinName(chunks) || uniqueJoin(chunks).trim();
}

/**
 * Drag-box character name. The blue name line is cropped once and read once.
 */
export async function recognizeNameInRect(
  image: File | Blob | string,
  rect: RatioRect,
  expectedName?: string,
): Promise<NameOcrResult> {
  const previewDataUrl = await cropNameRectForOcr(image, rect);
  const result = await recognizeWithPaddle(
    [previewDataUrl],
    "leaderboard_name",
  );
  const chunks = [result.text, ...result.lines].filter(Boolean);
  const nameText = nameTextFrom(chunks);
  if (
    expectedName &&
    nameText &&
    !extractDetectedName(nameText, expectedName).matched
  ) {
    return { nameText, previewDataUrl };
  }
  return {
    nameText,
    previewDataUrl,
  };
}

export async function recognizeNameAtClick(
  image: File | Blob | string,
  xRatio: number,
  yRatio: number,
  expectedName?: string,
): Promise<NameOcrResult> {
  const bundle = await buildNameClickCrops(image, xRatio, yRatio);
  const result = await recognizeWithPaddle(
    [bundle.colorDataUrl, ...bundle.crops],
    "leaderboard_name",
  );
  const nameText = uniqueJoinName([result.text, ...result.lines]);
  if (
    expectedName &&
    !extractDetectedName(nameText, expectedName).matched &&
    result.text
  ) {
    return {
      nameText: uniqueJoinName([nameText, result.text]),
      previewDataUrl: bundle.previewDataUrl,
    };
  }
  return {
    nameText,
    previewDataUrl: bundle.previewDataUrl,
  };
}
