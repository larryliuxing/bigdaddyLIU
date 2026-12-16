#!/usr/bin/env python3
"""Recognize the game's ornate gold-radical name font by glyph templates."""
from __future__ import annotations

from pathlib import Path
from typing import Iterable

import numpy as np
from PIL import Image, ImageOps

TEMPLATE_DIR = Path(__file__).resolve().parent / "font_templates"
SAMPLE_DIR = Path(__file__).resolve().parent / "samples"
MIN_SCORE = 0.62
# High enough that ordinary CJK (≈0.33–0.38) still falls through to Paddle.
ORNATE_FONT_SCORE = 0.48

_TEMPLATE_CACHE: dict[str, np.ndarray] | None = None

# User-confirmed names (6 glyphs each).
# Do not use the lookalikes U+9458 / U+5D84 / U+5D83.
NAME_1 = "\u9468\u9f93\u5dc4\u9f93\u5dc3\u9468"
# 鑨豅贚鑨贚巄-乐哥-天刀-惊灵. Third and fifth are both 贝.
# A tall row cuts the third glyph into 人 until the row is shrunk.
NAME_2 = "\u9468\u8c45\u8d1a\u9468\u8d1a\u5dc4"
# 鑨鑨爖龓鑨鑨-南伊.
NAME_3 = "\u9468\u9468\u7216\u9f93\u9468\u9468"
NAME_4 = "\u9468\u8d1a\u8d1a\u8c45\u7216\u5dc3"
NAME_5 = "\u9468\u9468\u9f93\u9468\u9468\u9468"
NAME_6 = "\u9468\u7216\u5dc4\u5dc3\u7932\u8c45"
NAME_7 = "\u9468\u9f93\u5fbf\u8d1a\u8d1a\u9468"
NAME_8 = "\u5131\u5131\u5131\u6f0b\u6f0b\u6f0b"
# 爖徿贚巄礲蠬-bob1-carry. 虫字旁 蠬 is new.
NAME_9 = "\u7216\u5fbf\u8d1a\u5dc4\u7932\u882c"
# 鑨龓鑨龓爖爖-天堂GM. The third glyph's 金 radical sits in a gap
# the valley splitter used to clip off, leaving a 贝-shaped remnant.
NAME_10 = "\u9468\u9f93\u9468\u9f93\u7216\u7216"
# 鑨徿龓躘豅巃-红唇猎客. 足字旁 躘 must stay distinct from 金 鑨.
NAME_11 = "\u9468\u5fbf\u9f93\u8e98\u8c45\u5dc3"
# 鑨龓鑨龓贚爖-灰豆. Same 金 third glyph as 天堂GM; the fifth is 贝
# 贚, not 火 爖. These two names differ by that one glyph, so the
# 贝 reading must stay a known name or the 1-edit snap rewrites it
# into 天堂GM.
NAME_12 = "\u9468\u9f93\u9468\u9f93\u8d1a\u7216"
# 鑨鑨爖鑨龓爖-老子. Third is 火 and fifth is 龙; 南伊 is 火 then 金.
# The second glyph's unshifted crop prefers 贝, and the shift search
# recovers 金. A single 贝 slip must stay this known name.
NAME_13 = "\u9468\u9468\u7216\u9468\u9f93\u7216"
# 鑨鑨贚徿鑨鑨-秒杀的快感. Third is 贝, fifth is 金.
# A tall row used to read the middle two glyphs as 人 (儱).
NAME_14 = "\u9468\u9468\u8d1a\u5fbf\u9468\u9468"
NAME_LUOLONG = NAME_1
KNOWN_NAMES = (
    NAME_1,
    NAME_2,
    NAME_3,
    NAME_4,
    NAME_5,
    NAME_6,
    NAME_7,
    NAME_8,
    NAME_9,
    NAME_10,
    NAME_11,
    NAME_12,
    NAME_13,
    NAME_14,
)

# Human-read labels for sample crops (left-to-right).
SEED_LABELS = {
    "name-luolong-1.png": list(NAME_1),
    "name-2.png": list(NAME_2),
    # 乐哥 at a taller size. Third 贝 is recovered by shrinking the row.
    # The second glyph still prefers 金; do not teach that crop.
    "name-2b.png": list(NAME_2),
    "name-3.png": list(NAME_3),
    # 南伊, same six glyphs as name-3. Already read exactly; keep it
    # out of the banks.
    "name-3b.png": list(NAME_3),
    "name-4.png": list(NAME_4),
    "name-4b.png": list(NAME_4),
    "name-4c.png": list(NAME_4),
    "name-5.png": list(NAME_5),
    "name-6.png": list(NAME_6),
    "name-6b.png": list(NAME_6),
    # Same 山/石 name. The valley cut drops 火 and 山, so the row used to
    # read 鑨贚鑨巃礲豅. Recovered by putting those radicals back; the crops
    # stay out of the banks.
    "name-6c.png": list(NAME_6),
    "name-7.png": list(NAME_7),
    "name-7b.png": list(NAME_7),
    "name-8.png": list(NAME_8),
    "name-8b.png": list(NAME_8),
    "name-9.png": list(NAME_9),
    "name-10.png": list(NAME_10),
    "name-11.png": list(NAME_11),
    # 红唇猎客 at a taller screenshot size. Same six glyphs as name-11.
    "name-11b.png": list(NAME_11),
    "name-12.png": list(NAME_12),
    "name-13.png": list(NAME_13),
    "name-14.png": list(NAME_14),
}


def _ink_mask(gray: np.ndarray, invert: bool) -> np.ndarray:
    if invert:
        gray = 255 - gray
    thresh = max(40, int(np.percentile(gray, 70)))
    return gray >= thresh


def _row_spans(ink: np.ndarray, width: int, height: int) -> list[tuple[int, int]]:
    row_hits = ink.sum(axis=1) > max(3, width * 0.015)
    bands: list[tuple[int, int]] = []
    start = None
    for y, on in enumerate(row_hits):
        if on and start is None:
            start = y
        elif not on and start is not None:
            if y - start >= 8:
                bands.append((start, y))
            start = None
    if start is not None and height - start >= 8:
        bands.append((start, height))
    return bands


def split_rows(img: Image.Image) -> list[Image.Image]:
    gray = np.array(img.convert("L"))
    height, width = gray.shape
    direct = _ink_mask(gray, invert=False)
    spans = _row_spans(direct, width, height)
    # A long dark list is mostly background, so the light names used to
    # fall under a 4% cutoff. Inverting that mask paints the background
    # as ink and glues every name into one band. A column already flipped
    # to dark-on-white does the same glue the other way. Keep whichever
    # polarity actually separates rows.
    if len(spans) < 2 or float(direct.mean()) > 0.55:
        inverted = _ink_mask(gray, invert=True)
        inv_spans = _row_spans(inverted, width, height)
        if len(inv_spans) > len(spans) and float(inverted.mean()) < 0.55:
            spans = inv_spans
    rows = []
    for a, b in spans:
        pad = 3
        rows.append(img.crop((0, max(0, a - pad), width, min(height, b + pad))))
    return rows


def _left_text_x(ink: np.ndarray) -> int:
    height, width = ink.shape
    col = ink.sum(axis=0)
    threshold = max(2, height * 0.18)
    runs: list[tuple[int, int]] = []
    start = None
    for x, v in enumerate(col):
        if v >= threshold and start is None:
            start = x
        elif v < threshold and start is not None:
            if x - start >= 4:
                runs.append((start, x))
            start = None
    if start is not None and width - start >= 4:
        runs.append((start, width))
    if not runs:
        return 0
    if len(runs) >= 2:
        first_w = runs[0][1] - runs[0][0]
        typical = (runs[-1][1] - runs[0][0]) / 6
        # Skip a thin leftover radical/speck, not a full 6-glyph cell (≈ typical).
        if first_w <= 12 and first_w < typical * 0.55:
            return max(0, runs[1][0] - 1)
    return max(0, runs[0][0])


def _ink_span(col: np.ndarray, min_val: float = 1.0) -> tuple[int, int] | None:
    hits = np.where(col >= min_val)[0]
    if hits.size == 0:
        return None
    return int(hits[0]), int(hits[-1]) + 1


def _equal_bands(start: int, end: int, count: int) -> list[tuple[int, int]]:
    span = max(0, end - start)
    return [
        (start + int(i * span / count), start + int((i + 1) * span / count))
        for i in range(count)
    ]


def _refine_bands(col: np.ndarray, bands: list[tuple[int, int]], search: int = 5) -> list[tuple[int, int]]:
    if len(bands) < 2:
        return bands
    cuts = [bands[0][0]]
    for i in range(1, len(bands)):
        guess = bands[i][0]
        lo = max(cuts[-1] + 4, guess - search)
        hi = min(bands[i][1] - 4, guess + search)
        if hi <= lo:
            cuts.append(guess)
            continue
        window = col[lo:hi]
        cuts.append(lo + int(np.argmin(window)))
    cuts.append(bands[-1][1])
    return [(cuts[i], cuts[i + 1]) for i in range(len(cuts) - 1)]


def _row_glyph_bands(row: Image.Image, expected: int = 6) -> tuple[int, int, list[tuple[int, int]]]:
    gray = np.array(row.convert("L"))
    invert = gray.mean() > 140
    ink = _ink_mask(gray, invert=invert)
    left = _left_text_x(ink)
    text = ink[:, left:]
    _height, width = text.shape
    col = text.sum(axis=0)
    span = _ink_span(col, min_val=2.0) or _ink_span(col, min_val=1.0) or (0, width)
    if (span[1] - span[0]) >= expected * 8:
        bands = _refine_bands(col, _equal_bands(span[0], span[1], expected))
    elif width >= expected * 8:
        bands = _refine_bands(col, _equal_bands(0, width, expected))
    else:
        bands = [(0, width)]
    return left, width, bands


def _crop_band(row: Image.Image, left: int, width: int, start: int, end: int) -> Image.Image:
    return row.crop((left + max(0, start - 1), 0, left + min(width, end + 1), row.height))


def split_glyphs(row: Image.Image, expected: int | None = None) -> list[Image.Image]:
    gray = np.array(row.convert("L"))
    invert = gray.mean() > 140
    ink = _ink_mask(gray, invert=invert)
    left = _left_text_x(ink)
    text = ink[:, left:]
    height, width = text.shape
    col = text.sum(axis=0)
    span = _ink_span(col, min_val=2.0) or _ink_span(col, min_val=1.0)
    if expected is None:
        if span:
            typical = max(28, height - 2)
            guess = int(round((span[1] - span[0]) / typical))
            expected = 6 if guess >= 6 else 5 if guess >= 5 else max(2, guess)
        else:
            expected = 6
    if span and (span[1] - span[0]) >= expected * 8:
        merged = _refine_bands(col, _equal_bands(span[0], span[1], expected))
    elif width >= expected * 8:
        merged = _refine_bands(col, _equal_bands(0, width, expected))
    else:
        merged = [(0, width)]
    glyphs = []
    for a, b in merged:
        glyphs.append(_crop_band(row, left, width, a, b))
    return glyphs


# Clipping the left radical turns 金 (鑨) into something the templates call 贝 (贚).
# 足 (躘) is the other lookalike. A wider crop is kept only for that swap.
_RADICAL_TWINS = (
    frozenset({"\u9468", "\u8d1a"}),  # 金 / 贝
    frozenset({"\u9468", "\u8e98"}),  # 金 / 足
)
_GOLD = "\u9468"
_SHELL = "\u8d1a"
_MOUNTAIN = "\u5dc4"
_FIRE = "\u7216"


def _plain_label(
    glyph: Image.Image,
    templates: dict[str, np.ndarray],
) -> tuple[str, float]:
    return _score_vec(_feature(glyph), templates)


# Valley search is a fixed 5px window tuned on ~32px-tall rows. A taller
# screenshot lands that cut inside the radical, so 徿 / 龓 / 贚 read as
# 金 or 人. Shrink only those tall rows; samples already near this
# height stay pixel-for-pixel.
_TEMPLATE_ROW_HEIGHT = 34
_TALL_ROW_HEIGHT = 40


def _fit_template_row(row: Image.Image) -> Image.Image:
    if row.height <= _TALL_ROW_HEIGHT:
        return row
    width = max(8, int(round(row.width * _TEMPLATE_ROW_HEIGHT / row.height)))
    return row.resize((width, _TEMPLATE_ROW_HEIGHT), Image.Resampling.LANCZOS)


def glyphs_for_row(
    row: Image.Image,
    templates: dict[str, np.ndarray] | None = None,
    expected: int = 6,
) -> list[Image.Image]:
    """Split a name row.

    The valley cut likes the gap between a left radical and the dragon
    body. A narrow remnant of 金 is put back only for the 金/贝 or 金/足
    twin. Two other clips stay local:

    - 火 clipped to a narrow 贝. Accept 火 only when the wider crop is a
      clear match (score ≥ 0.90), so a real 贝 is left alone.
    - 山 clipped by 1–3px. The cell is still full width and scores as a
      weak 金 (about 0.50). A real 金 is already ≥ 0.75, so only that
      weak reading may become 山, and only when 山 itself clears 0.85.
    """
    row = _fit_template_row(row)
    left, width, bands = _row_glyph_bands(row, expected)
    glyphs = [_crop_band(row, left, width, a, b) for a, b in bands]
    if not templates or len(bands) != expected:
        return glyphs
    widths = [b - a for a, b in bands]
    median = sorted(widths)[len(widths) // 2]
    if median < 8:
        return glyphs
    for i, (start, end) in enumerate(bands):
        base_label, base_score = _plain_label(glyphs[i], templates)
        replaced = False
        if widths[i] < median * 0.75 and base_label in {_GOLD, _SHELL, "\u8e98"}:
            best_glyph = glyphs[i]
            best_label = base_label
            best_score = base_score
            for extra in range(6, 14):
                na = start - extra
                if na < bands[0][0] - 2 or end - na > median * 1.25:
                    continue
                candidate = _crop_band(row, left, width, na, end)
                label, score = _plain_label(candidate, templates)
                twin = (
                    score > best_score + 0.01
                    and frozenset({label, base_label}) in _RADICAL_TWINS
                )
                # 贝 remnant of 火. A small bump is not enough: the wider
                # crop has to be an obvious 火, above the original 贝.
                fire = (
                    base_label == _SHELL
                    and label == _FIRE
                    and score >= 0.90
                    and score > base_score + 0.12
                    and score > best_score
                )
                if twin or fire:
                    best_score = score
                    best_label = label
                    best_glyph = candidate
            if best_label != base_label:
                glyphs[i] = best_glyph
                replaced = True
        # 山 sits in a 1–3px gap, so the cell is not narrow and the
        # remnant is a weak 金. Do not touch a 金 the banks already trust.
        if replaced or base_label != _GOLD or base_score >= 0.70:
            continue
        best_glyph = glyphs[i]
        best_label = base_label
        best_score = base_score
        for extra in range(1, 5):
            na = start - extra
            if na < bands[0][0] - 2 or end - na > median * 1.25:
                continue
            candidate = _crop_band(row, left, width, na, end)
            label, score = _plain_label(candidate, templates)
            if (
                label == _MOUNTAIN
                and score >= 0.85
                and score > base_score + 0.25
                and score > best_score
            ):
                best_score = score
                best_label = label
                best_glyph = candidate
        if best_label != base_label:
            glyphs[i] = best_glyph
    return glyphs


def _tight_ink(glyph: Image.Image) -> np.ndarray:
    gray = glyph.convert("L")
    if np.array(gray).mean() > 140:
        gray = ImageOps.invert(gray)
    arr = np.array(gray, dtype=np.float32)
    mask = arr > 40
    if mask.any():
        ys, xs = np.where(mask)
        arr = arr[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1]
    return arr


def _unit(arr: np.ndarray, size: int = 48) -> np.ndarray:
    img = Image.fromarray(arr.astype(np.uint8)).resize((size, size), Image.Resampling.LANCZOS)
    out = np.array(img, dtype=np.float32)
    out -= out.mean()
    norm = np.linalg.norm(out)
    if norm > 1e-6:
        out /= norm
    return out


def _normalize(glyph: Image.Image, size: int = 48) -> np.ndarray:
    return _unit(_tight_ink(glyph), size)


def _left_ink(glyph: Image.Image) -> np.ndarray:
    arr = _tight_ink(glyph)
    width = arr.shape[1]
    cut = max(4, int(round(width * 0.42)))
    return arr[:, :cut]


def _feature(glyph: Image.Image) -> np.ndarray:
    # Full glyph plus the left radical. These names share a dragon body
    # and differ by 金 / 贝 / 豕 / 火 / 山.
    full = _unit(_tight_ink(glyph)).ravel()
    left = _unit(_left_ink(glyph)).ravel()
    feat = np.concatenate([full, left, left])
    norm = np.linalg.norm(feat)
    if norm > 1e-6:
        feat = feat / norm
    return feat


def _shifted_glyphs(glyph: Image.Image) -> list[Image.Image]:
    width, height = glyph.size
    out = [glyph]
    for dx in (-3, -2, -1, 1, 2, 3):
        if dx > 0 and dx < width - 4:
            out.append(glyph.crop((dx, 0, width, height)))
        if dx < 0 and width + dx > 4:
            out.append(glyph.crop((0, 0, width + dx, height)))
    return out


# Crops that must not join an existing class. name-9's first glyph is 爖 but
# scores like 鑨 and would steal a real 金; its 巄 crop flips another row's
# third glyph. name-10 is recovered by putting the 金 radical back, so its
# glyphs stay out of the banks. name-11 only contributes the new 足 radical.
SEED_SKIP_INDEX = {
    "name-9.png": {0, 2, 3, 4},
    "name-10.png": {0, 1, 2, 3, 4, 5},
    "name-11.png": {0, 1, 2, 4, 5},
    # 灰豆 is already read as 贝 with the existing banks. Teaching those
    # crops would move 金 / 火 scores on other rows.
    "name-12.png": {0, 1, 2, 3, 4, 5},
    # 山/石 is already NAME_6 once the clipped radicals are restored.
    # Seeding those crops would move 火 / 山 scores on other rows.
    "name-6c.png": {0, 1, 2, 3, 4, 5},
    # 南伊 is already NAME_3. 老子 is already read with the current
    # banks; its second glyph is a 金/贝 borderline and must not be taught.
    "name-3b.png": {0, 1, 2, 3, 4, 5},
    "name-13.png": {0, 1, 2, 3, 4, 5},
    # Tall crops of names the current banks already read once the row
    # is back at template height. Do not teach those pixels into a class.
    "name-11b.png": {0, 1, 2, 3, 4, 5},
    "name-14.png": {0, 1, 2, 3, 4, 5},
    "name-2b.png": {0, 1, 2, 3, 4, 5},
}


def collect_seed_pairs(exclude: set[str] | None = None) -> list[tuple[str, Image.Image]]:
    skip = exclude or set()
    pairs: list[tuple[str, Image.Image]] = []
    templates = load_templates()
    for filename, chars in SEED_LABELS.items():
        if filename in skip:
            continue
        path = SAMPLE_DIR / filename
        if not path.is_file():
            raise FileNotFoundError(path)
        img = Image.open(path).convert("RGB")
        row = (split_rows(img) or [img])[0]
        glyphs = glyphs_for_row(row, templates, expected=len(chars))
        if len(glyphs) != len(chars):
            raise ValueError(f"{filename}: glyph count mismatch")
        dropped = SEED_SKIP_INDEX.get(filename, set())
        for index, (label, glyph) in enumerate(zip(chars, glyphs)):
            if index in dropped:
                continue
            pairs.append((label, glyph))
    return pairs


def templates_from_pairs(pairs: Iterable[tuple[str, Image.Image]]) -> dict[str, np.ndarray]:
    buckets: dict[str, list[np.ndarray]] = {}
    for label, glyph in pairs:
        buckets.setdefault(label, []).append(_feature(glyph))
    return {label: np.stack(items, axis=0) for label, items in buckets.items()}


def save_templates(pairs: Iterable[tuple[str, Image.Image]]) -> None:
    global _TEMPLATE_CACHE
    TEMPLATE_DIR.mkdir(parents=True, exist_ok=True)
    for old in TEMPLATE_DIR.glob("*.npy"):
        old.unlink()
    for label, bank in templates_from_pairs(pairs).items():
        np.save(TEMPLATE_DIR / f"{label}.npy", bank)
    _TEMPLATE_CACHE = None


def load_templates() -> dict[str, np.ndarray]:
    global _TEMPLATE_CACHE
    if _TEMPLATE_CACHE is not None:
        return _TEMPLATE_CACHE
    if not TEMPLATE_DIR.exists():
        return {}
    out = {}
    for path in TEMPLATE_DIR.glob("*.npy"):
        out[path.stem] = np.load(path)
    _TEMPLATE_CACHE = out
    return out


def _score_vec(vec: np.ndarray, templates: dict[str, np.ndarray]) -> tuple[str, float]:
    best_label = ""
    best = -1.0
    query = vec.ravel()
    for label, tmpl in templates.items():
        bank = tmpl if tmpl.ndim == 2 else tmpl.reshape(tmpl.shape[0], -1)
        score = float(np.max(bank @ query))
        if score > best:
            best = score
            best_label = label
    return best_label, best


def snap_known_name(name: str) -> str:
    """Small list crops often swap 鑨/贚 on the first glyph. A unique
    1-glyph miss snaps to that known name. 天堂GM and 灰豆 differ only
    at the fifth glyph (火 爖 / 贝 贚); both stay in KNOWN_NAMES so a
    correct 贝 is not rewritten into 火."""
    if not name or name in KNOWN_NAMES:
        return name
    if len(name) != 6:
        return name
    hits = [
        known
        for known in KNOWN_NAMES
        if len(known) == 6 and sum(a != b for a, b in zip(name, known)) == 1
    ]
    if len(hits) == 1:
        return hits[0]
    return name


def match_glyphs(
    glyphs: list[Image.Image],
    templates: dict[str, np.ndarray],
) -> tuple[str, float, list[float]]:
    if not templates or not glyphs:
        return "", 0.0, []
    chars: list[str] = []
    scores: list[float] = []
    for glyph in glyphs:
        best_label = ""
        best = -1.0
        for variant in _shifted_glyphs(glyph):
            label, score = _score_vec(_feature(variant), templates)
            if score > best:
                best = score
                best_label = label
        chars.append(best_label)
        scores.append(best)
    if not scores:
        return "", 0.0, []
    return "".join(chars), float(sum(scores) / len(scores)), scores


def _split_candidates(row: Image.Image) -> list[list[Image.Image]]:
    gray = np.array(row.convert("L"))
    invert = gray.mean() > 140
    ink = _ink_mask(gray, invert=invert)
    left = _left_text_x(ink)
    text = ink[:, left:]
    _height, width = text.shape
    col = text.sum(axis=0)
    span = _ink_span(col, min_val=2.0) or _ink_span(col, min_val=1.0) or (0, width)
    out: list[list[Image.Image]] = []
    count = 6
    if (span[1] - span[0]) < count * 8:
        return out
    for off in range(-3, 4):
        start = max(0, span[0] + off)
        end = min(width, span[1] + off)
        if end - start < count * 8:
            continue
        bands = _refine_bands(col, _equal_bands(start, end, count))
        glyphs = []
        for a, b in bands:
            crop = row.crop(
                (
                    left + max(0, a - 3),
                    0,
                    left + min(width, b + 3),
                    row.height,
                )
            )
            glyphs.append(crop)
        out.append(glyphs)
    return out


def _prepare_ornate(img: Image.Image) -> Image.Image:
    gray = img.convert("L")
    if np.array(gray).mean() > 140:
        return ImageOps.invert(gray).convert("RGB")
    return img


def best_ornate_match(
    row: Image.Image,
    templates: dict[str, np.ndarray] | None = None,
) -> tuple[str, float]:
    if templates is None:
        templates = load_templates()
    if not templates:
        return "", 0.0
    row = _fit_template_row(row)
    best_name = ""
    best_key = (-1.0, -1.0)
    glyphs = glyphs_for_row(row, templates, expected=6)
    if len(glyphs) == 6:
        name, score, parts = match_glyphs(glyphs, templates)
        best_key = (score, min(parts) if parts else -1.0)
        best_name = name
        # Default 6-split is already ornate, or clearly ordinary CJK.
        # Skip the ±3px offset search — that is what made 鑨贚贚豅爖巃
        # (and leftover rows next to it) feel expensive on mixed lists.
        if score >= MIN_SCORE or score < ORNATE_FONT_SCORE - 0.04:
            return snap_known_name(best_name), float(score)
    for glyphs in _split_candidates(row):
        if len(glyphs) != 6:
            continue
        name, score, parts = match_glyphs(glyphs, templates)
        key = (score, min(parts) if parts else -1.0)
        if key > best_key:
            best_key = key
            best_name = name
    return snap_known_name(best_name), float(max(0.0, best_key[0]))


def looks_like_ornate_font(
    row: Image.Image,
    templates: dict[str, np.ndarray] | None = None,
) -> bool:
    _name, score = best_ornate_match(row, templates)
    return score >= ORNATE_FONT_SCORE


def recognize_ornate_image(
    img: Image.Image,
    templates: dict[str, np.ndarray] | None = None,
) -> list[tuple[str, float]]:
    if templates is None:
        templates = load_templates()
    if not templates:
        return []
    img = _prepare_ornate(img)
    rows = split_rows(img)
    if not rows:
        rows = [img]
    found: list[tuple[str, float]] = []
    for row in rows:
        name, score = best_ornate_match(row, templates)
        if name and score >= MIN_SCORE:
            found.append((name, score))
    return found
