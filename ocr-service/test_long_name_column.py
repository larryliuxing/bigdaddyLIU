#!/usr/bin/env python3
"""A tall name list is cut into short plates, not one crushed column."""
from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw

from ornate_names import split_rows
from server import (
    PARTICIPANT_DET_LIMIT,
    PARTICIPANT_LINE_H,
    PARTICIPANT_LINE_MAX_W,
    participant_line_images,
    prepare_participant_plates,
)


def _name_column(rows: int, row_h: int = 28, gap: int = 72, width: int = 280, dark: bool = True) -> Image.Image:
    height = rows * (row_h + gap) + gap
    bg = (14, 16, 20) if dark else (255, 255, 255)
    fg = (148, 152, 158) if dark else (28, 28, 32)
    img = Image.new("RGB", (width, height), bg)
    draw = ImageDraw.Draw(img)
    y = gap
    for _ in range(rows):
        draw.rectangle((18, y, 18 + 90 + (_ % 5) * 24, y + row_h), fill=fg)
        y += row_h + gap
    return img


def _assert_sliced(img: Image.Image, label: str, min_rows: int) -> None:
    bands = split_rows(img)
    plates = prepare_participant_plates(img)
    assert len(bands) >= min_rows, f"{label} split {len(bands)} rows"
    assert len(plates) >= 2, f"{label} returned {len(plates)} plate(s)"
    for plate in plates:
        assert plate.height <= PARTICIPANT_DET_LIMIT, f"{label} plate {plate.size}"
        assert plate.height < img.height * 0.5, f"{label} plate still holds the column {plate.size}"
    print(f"{label}: {img.size} -> {len(bands)} rows, {len(plates)} plates {[p.size for p in plates]}")


def _assert_lines(img: Image.Image, label: str, min_rows: int) -> None:
    lines = participant_line_images(img)
    assert len(lines) >= min_rows, f"{label} lines {len(lines)}"
    for line in lines:
        assert line.height <= PARTICIPANT_LINE_H + 8, f"{label} line {line.size}"
        assert line.width <= PARTICIPANT_LINE_MAX_W, f"{label} line {line.size}"
    print(f"{label}: {img.size} -> {len(lines)} lines, first {lines[0].size}")


def main() -> None:
    _assert_sliced(_name_column(15), "dark-15", 12)
    _assert_sliced(_name_column(15, dark=False), "white-15", 12)
    _assert_sliced(_name_column(30, gap=80), "dark-30", 24)
    _assert_sliced(_name_column(45), "dark-45", 40)
    _assert_lines(_name_column(15), "lines-15", 12)
    _assert_lines(_name_column(15, dark=False), "lines-white-15", 12)
    _assert_lines(_name_column(45), "lines-45", 40)

    samples = Path(__file__).resolve().parent / "samples"
    paste = Image.open(samples / "name-list-paste.png")
    assert len(split_rows(paste)) == 7
    mixed = Image.open(samples / "name-list-mixed.png")
    assert len(split_rows(mixed)) == 6
    single = Image.open(samples / "name-6.png")
    assert len(split_rows(single)) == 1
    print("long name column plates ok")


if __name__ == "__main__":
    main()
