#!/usr/bin/env python3
"""Local PaddleOCR service for every guild screenshot recognition path.

CPU threads are capped at 1 so a name or item scan cannot pin every core
and freeze the Next.js process. Crops, templates, and score cutoffs are
unchanged — thread count does not alter the recognized text.
"""
from __future__ import annotations

import os

# Must be set before numpy / paddle load their BLAS pools.
# Assignment, not setdefault: a parent env of "8" must not win.
# ACTIVE wait (the default) keeps those threads spinning after the model
# loads. On a quiet VPS that spin plus the default CPU-memory reserve grows
# until the box swaps and only a hard reboot recovers it. PASSIVE parks
# the threads. One thread, same pixels, same text.
os.environ["OMP_NUM_THREADS"] = "1"
os.environ["MKL_NUM_THREADS"] = "1"
os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["NUMEXPR_NUM_THREADS"] = "1"
os.environ["VECLIB_MAXIMUM_THREADS"] = "1"
os.environ["OMP_WAIT_POLICY"] = "PASSIVE"
os.environ["KMP_BLOCKTIME"] = "0"
os.environ["MKL_DYNAMIC"] = "FALSE"
# oneDNN retunes on every new crop size and holds the process long enough
# for the site to report 识别超时. Same model, no kernel autotune.
os.environ["FLAGS_use_mkldnn"] = "0"
os.environ["FLAGS_enable_mkldnn"] = "0"
# Default allocator reserves a large slice of RAM at startup. auto_growth
# only takes what the model uses, so an idle box does not slide into swap.
os.environ["FLAGS_allocator_strategy"] = "auto_growth"
os.environ["FLAGS_eager_delete_tensor_gb"] = "0"

import base64
import io
import json
import multiprocessing as mp
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from queue import Empty
from typing import Any, Optional

sys.path.insert(0, str(Path(__file__).resolve().parent))

from PIL import Image, ImageEnhance, ImageOps

# A 5× boss-name crop of a long list decodes to tens of megapixels.
# Refuse that before it is allocated; the box otherwise swaps and
# stays dead until a hard reboot.
Image.MAX_IMAGE_PIXELS = 8_000_000

HOST = os.environ.get("GUILD_OCR_HOST", "127.0.0.1")
PORT = int(os.environ.get("GUILD_OCR_PORT", "8765"))
MAX_IMAGE_BYTES = 6_000_000
MAX_IMAGES = 4
PADDLE_TIMEOUT_SEC = 12.0
# Ordinary roster lines share this budget with the one CPU thread.
# Shorter than the Node request timeout so a slow read still returns
# the ornate names already matched.
LEFTOVER_PADDLE_TIMEOUT_SEC = 8.0
RECOGNIZE_DEADLINE_SEC = 14.0

DATA_URL_RE = re.compile(
    r"^data:image/(png|jpeg|jpg|webp);base64,(.+)$",
    re.IGNORECASE | re.DOTALL,
)

_ocr: Any = None
_ocr_api = ""
_line_model: Any = None
_models_ready = False
_models_error = ""
_load_lock = threading.Lock()
_recognize_lock = threading.Lock()
_worker_guard = threading.Lock()
_worker: Optional[mp.Process] = None
_job_q: Any = None
_res_q: Any = None
_job_seq = 0
_reload_lock = threading.Lock()
_reload_running = False
PADDLE_MAX_EDGE = 640
BUSY_ERROR = "上一次识别还在进行，请稍后再试"


def _park_blas_threads() -> None:
    """Ask a loaded OpenMP runtime to sleep instead of spin. Best effort."""
    import ctypes

    for libname in ("libiomp5.so", "libomp.so", "libgomp.so.1"):
        try:
            lib = ctypes.CDLL(libname)
        except OSError:
            continue
        blocktime = getattr(lib, "kmp_set_blocktime", None)
        if blocktime:
            blocktime.argtypes = [ctypes.c_int]
            blocktime(0)
        omp_threads = getattr(lib, "omp_set_num_threads", None)
        if omp_threads:
            omp_threads.argtypes = [ctypes.c_int]
            omp_threads(1)
        return


def _limit_cpu_threads() -> None:
    """One intra-op thread. Same pixels in, same text out."""
    try:
        import paddle

        setter = getattr(paddle, "set_num_threads", None)
        if setter:
            setter(1)
        flags = getattr(paddle, "set_flags", None)
        if flags:
            flags(
                {
                    "FLAGS_use_mkldnn": False,
                    "FLAGS_enable_mkldnn": False,
                }
            )
    except Exception as exc:
        print(f"[guild-ocr] could not cap paddle threads: {exc}", flush=True)
    try:
        _park_blas_threads()
    except Exception as exc:
        print(f"[guild-ocr] could not park blas threads: {exc}", flush=True)


def get_ocr() -> Any:
    global _ocr, _ocr_api
    if _ocr is not None:
        return _ocr
    from paddleocr import PaddleOCR

    # PaddleOCR 3.x — PP-OCRv5 server is better on decorative CJK.
    # cpu_threads / enable_mkldnn are applied when the predictor is built.
    # The env vars alone lose: the pipeline defaults to every core and
    # oneDNN, then those threads keep spinning after the call returns.
    base_kwargs: dict[str, Any] = {
        "lang": "ch",
        "ocr_version": "PP-OCRv5",
        "use_doc_orientation_classify": False,
        "use_doc_unwarping": False,
        "use_textline_orientation": False,
        # 4096 with the pipeline's default limit_type "min" enlarged a
        # 76px-tall ordinary name line until one CPU thread exceeded
        # the HTTP timeout. Detection only needs the long side; the
        # recognizer still crops the original pixels. Ornate names
        # never reach this model — they stay on the glyph templates.
        "text_det_limit_side_len": 960,
        "text_det_limit_type": "max",
    }
    for extra in (
        {"device": "cpu", "cpu_threads": 1, "enable_mkldnn": False},
        {"cpu_threads": 1, "enable_mkldnn": False},
        {},
    ):
        try:
            _ocr = PaddleOCR(**base_kwargs, **extra)
            _ocr_api = "predict"
            _limit_cpu_threads()
            return _ocr
        except TypeError:
            _ocr = None
            continue

    # PaddleOCR 2.x
    try:
        _ocr = PaddleOCR(use_angle_cls=True, lang="ch", show_log=False)
    except TypeError:
        _ocr = PaddleOCR(use_angle_cls=True, lang="ch")
    _ocr_api = "ocr"
    _limit_cpu_threads()
    return _ocr


def decode_image(raw: str) -> Image.Image:
    text = (raw or "").strip()
    if text.startswith("data:image/"):
        match = DATA_URL_RE.match(text)
        if not match:
            raise ValueError("unsupported image")
        blob = base64.b64decode(match.group(2))
    else:
        blob = base64.b64decode(text)
    if not blob or len(blob) > MAX_IMAGE_BYTES:
        raise ValueError("image too large")
    img = Image.open(io.BytesIO(blob))
    width, height = img.size
    # Header check, before the pixels are allocated. Twice the cap is
    # what Pillow turns into an exception; anything above the cap still
    # has to be refused or a boss-list crop swaps the machine.
    if width <= 0 or height <= 0 or width * height > Image.MAX_IMAGE_PIXELS:
        raise ValueError("image too large")
    return img.convert("RGB")


def _box_top(box: Any) -> float:
    try:
        if isinstance(box, dict):
            return float(box.get("y", 0) or 0)
        if hasattr(box, "__len__") and len(box) >= 2:
            # rec_boxes is xyxy: [x1, y1, x2, y2]. Polys are point lists.
            if len(box) == 4 and not hasattr(box[0], "__len__"):
                return float(box[1])
            ys = [float(pt[1]) for pt in box]
            return min(ys)
    except Exception:
        return 0.0
    return 0.0


def _as_list(value: Any) -> list[Any]:
    if value is None:
        return []
    if isinstance(value, str):
        return [value]
    try:
        return list(value)
    except TypeError:
        return [value]


def collect_from_predict(result: Any) -> list[tuple[float, str, float]]:
    rows: list[tuple[float, str, float]] = []
    items = result if isinstance(result, list) else [result]
    for item in items:
        rec: dict[str, Any] = {}
        if isinstance(item, dict):
            rec = item
        elif hasattr(item, "json") and isinstance(item.json, dict):
            rec = item.json.get("res", item.json)
        elif hasattr(item, "keys"):
            rec = {k: item[k] for k in item.keys()}  # type: ignore[index]
        texts = _as_list(rec.get("rec_texts", rec.get("rec_text")))
        scores = _as_list(rec.get("rec_scores", rec.get("rec_score")))
        boxes = _as_list(
            rec.get("rec_boxes", rec.get("rec_polys", rec.get("dt_polys"))),
        )
        for i, text in enumerate(texts):
            cleaned = str(text or "").strip()
            if not cleaned:
                continue
            box = boxes[i] if i < len(boxes) else None
            score = float(scores[i]) if i < len(scores) else 1.0
            rows.append((_box_top(box), cleaned, score))
    return rows


def collect_from_ocr(result: Any) -> list[tuple[float, str, float]]:
    rows: list[tuple[float, str, float]] = []
    pages = result if isinstance(result, list) else [result]
    for page in pages:
        if not page:
            continue
        for item in page:
            if not item:
                continue
            box = item[0] if len(item) > 0 else None
            payload = item[1] if len(item) > 1 else item
            if isinstance(payload, (list, tuple)):
                text = str(payload[0] if payload else "").strip()
                score = float(payload[1]) if len(payload) > 1 else 1.0
            else:
                text = str(payload or "").strip()
                score = 1.0
            if text:
                rows.append((_box_top(box), text, score))
    return rows


def _predict_rows(
    img: Image.Image,
    det_limit: int = 0,
) -> list[tuple[float, str, float]]:
    import numpy as np

    ocr = get_ocr()
    arr = np.array(img)
    kwargs: dict[str, Any] = {}
    if det_limit:
        # Detection cost follows the long side. Name plates are already
        # small; this stops a wide party row from being scanned at 960.
        kwargs["text_det_limit_side_len"] = int(det_limit)
        kwargs["text_det_limit_type"] = "max"
    if _ocr_api == "predict" and hasattr(ocr, "predict"):
        rows = collect_from_predict(ocr.predict(arr, **kwargs))
    elif hasattr(ocr, "ocr"):
        try:
            rows = collect_from_ocr(ocr.ocr(arr, cls=True))
        except TypeError:
            rows = collect_from_ocr(ocr.ocr(arr))
    elif hasattr(ocr, "predict"):
        rows = collect_from_predict(ocr.predict(arr, **kwargs))
    else:
        raise RuntimeError("unsupported PaddleOCR API")
    try:
        _limit_cpu_threads()
    except Exception:
        pass
    return rows


def _text_from_any(result: Any) -> tuple[str, float]:
    rows: list[tuple[float, str, float]] = []
    try:
        rows = collect_from_predict(result)
    except Exception:
        rows = []
    if not rows:
        try:
            rows = collect_from_ocr(result)
        except Exception:
            rows = []
    if not rows:
        return "", 0.0
    _y, text, score = max(rows, key=lambda row: row[2])
    return text, score


def _tiny_line_model() -> Any:
    """Small recognizer for a name list. One CPU thread, no oneDNN.

    This is the phone-style model: a screenshot is already cut into
    lines, then a tiny recognizer reads them together. The server
    recognizer on the same lines took several seconds and ran past
    the page timeout. Ornate glyphs and item names stay on the big
    model.
    """
    global _line_model
    if _line_model is not None:
        return _line_model
    from paddlex import create_model
    from paddlex.inference.models.runners.paddle_static.config import (
        PaddlePredictorOption,
    )

    option = PaddlePredictorOption()
    option.device_type = "cpu"
    option.cpu_threads = 1
    option.run_mode = "paddle"
    _line_model = create_model(
        "PP-OCRv6_tiny_rec",
        device="cpu",
        pp_option=option,
        batch_size=32,
    )
    print("[guild-ocr] name lines use PP-OCRv6_tiny_rec", flush=True)
    return _line_model


def _pad_name_line(img: Image.Image) -> Image.Image:
    """One fixed shape for every name. Ragged widths make the recognizer retune."""
    width = PARTICIPANT_LINE_PAD_W
    height = PARTICIPANT_LINE_H
    canvas = Image.new("RGB", (width, height), (255, 255, 255))
    fitted = img.convert("RGB")
    if fitted.height != height or fitted.width > width:
        scale = min(width / max(1, fitted.width), height / max(1, fitted.height))
        fitted = fitted.resize(
            (max(1, int(fitted.width * scale)), max(1, int(fitted.height * scale))),
            Image.Resampling.BILINEAR,
        )
    canvas.paste(fitted, (0, max(0, (height - fitted.height) // 2)))
    return canvas


def _recognize_tiny_lines(
    images: list[Image.Image],
) -> list[tuple[float, str, float]]:
    """Read name lines in this process. The paddle worker is not involved.

    The worker is a daemon so a hung server model can be killed. The tiny
    recognizer finishes a long list in a fraction of a second and must
    stay alive; sending it through that daemon made the process exit
    after the first list. A long dark list used to fall through to that
    worker, the worker died, and reloading PP-OCRv5 rebooted the box.
    Small fixed-shape batches keep this call from growing into that.
    """
    import numpy as np

    model = _tiny_line_model()
    rows: list[tuple[float, str, float]] = []
    started = time.time()
    total = len(images)
    print(
        f"[guild-ocr] name lines via tiny x{total} "
        f"batch {PARTICIPANT_LINE_BATCH}",
        flush=True,
    )
    for start in range(0, total, PARTICIPANT_LINE_BATCH):
        batch = images[start : start + PARTICIPANT_LINE_BATCH]
        arrays = [np.array(_pad_name_line(img)) for img in batch]
        for y, text, score in _recognize_line_batch(model, "rec", arrays):
            rows.append((start + y, text, score))
    print(f"[guild-ocr] tiny name lines {time.time() - started:.2f}s", flush=True)
    return rows


def _line_recognizer() -> tuple[Any, str]:
    """Server recognizer, only if the tiny model cannot be loaded."""
    ocr = get_ocr()
    if _ocr_api == "ocr" and hasattr(ocr, "ocr"):
        return ocr, "ocr2"
    pipeline = None
    for attr in ("paddlex_pipeline", "_paddlex_pipeline", "pipeline"):
        pipeline = getattr(ocr, attr, None)
        if pipeline is not None:
            break
    if pipeline is not None:
        for name in ("text_rec_model", "_text_rec_model"):
            model = getattr(pipeline, name, None)
            if model is not None and hasattr(model, "predict"):
                return model, "rec"
    return ocr, "full"


def _rec_text_score(rec: Any) -> tuple[str, float]:
    if isinstance(rec, dict):
        text = rec.get("rec_text", "")
        score = rec.get("rec_score", 0.0)
    else:
        text, score = _text_from_any(rec)
    if isinstance(text, (list, tuple)):
        text = text[0] if text else ""
    try:
        score_f = float(score or 0.0)
    except (TypeError, ValueError):
        score_f = 0.0
    return str(text or "").strip(), score_f


def _recognize_line_batch(model: Any, mode: str, arrays: list[Any]) -> list[tuple[float, str, float]]:
    """One recognizer call for every name line. No document detection."""
    if not arrays:
        return []
    if mode == "ocr2":
        rows: list[tuple[float, str, float]] = []
        for index, arr in enumerate(arrays):
            try:
                result = model.ocr(arr, det=False, rec=True, cls=False)
            except TypeError:
                result = model.ocr(arr, det=False, rec=True)
            text, score = _text_from_any(result)
            if text:
                rows.append((float(index), text, score))
        return rows
    if mode == "rec":
        # The OCR pipeline calls the recognizer with the cropped lines
        # together: text_rec_model([line, line, ...]) -> rec_text/rec_score.
        # predict(one_array) is not that API and comes back empty.
        recognized = list(model(arrays))
        rows = []
        for index, rec in enumerate(recognized):
            text, score = _rec_text_score(rec)
            if text:
                rows.append((float(index), text, score))
        return rows
    import numpy as np

    rows = []
    for index, arr in enumerate(arrays):
        img = Image.fromarray(np.asarray(arr))
        got = _predict_rows(img, det_limit=320)
        if not got:
            continue
        _y, text, score = max(got, key=lambda row: row[2])
        if text:
            rows.append((float(index), text, score))
    return rows


def _recognize_line_pngs(pngs: list[bytes], budget_sec: float) -> list[tuple[float, str, float]]:
    import numpy as np

    model, mode = _line_recognizer()
    print(f"[guild-ocr] name lines via {mode} x{len(pngs)}", flush=True)
    arrays = [
        np.array(Image.open(io.BytesIO(png)).convert("RGB"))
        for png in pngs
    ]
    started = time.time()
    rows = _recognize_line_batch(model, mode, arrays)
    if time.time() - started > budget_sec:
        print("[guild-ocr] name lines ran past the budget", flush=True)
    return rows


def _worker_main(job_q: Any, res_q: Any) -> None:
    """Paddle lives in this process so a hung or failed scan can be killed."""
    if os.environ.get("GUILD_OCR_WORKER_SLEEP") == "1":
        job_q.get()
        time.sleep(60)
        return
    while True:
        job = job_q.get()
        if job is None:
            return
        if isinstance(job, tuple) and job and job[0] == "lines":
            _kind, job_id, pngs, budget = job
            try:
                res_q.put((job_id, _recognize_line_pngs(list(pngs), float(budget)), ""))
            except Exception as exc:
                res_q.put((job_id, [], str(exc)))
            continue
        job_id, png, det_limit = job
        try:
            img = Image.open(io.BytesIO(png)).convert("RGB")
            res_q.put((job_id, _predict_rows(img, int(det_limit or 0)), ""))
        except Exception as exc:
            res_q.put((job_id, [], str(exc)))


def _stop_worker() -> None:
    """Kill a paddle process that did not return. Leaving it alive pegs the box."""
    global _worker, _job_q, _res_q
    proc = _worker
    _worker = None
    _job_q = None
    _res_q = None
    if proc is None:
        return
    if proc.is_alive():
        proc.terminate()
        proc.join(2)
    if proc.is_alive():
        proc.kill()
        proc.join(1)


def _start_worker() -> None:
    global _worker, _job_q, _res_q
    ctx = mp.get_context("spawn")
    _job_q = ctx.Queue()
    _res_q = ctx.Queue()
    _worker = ctx.Process(
        target=_worker_main,
        args=(_job_q, _res_q),
        name="guild-ocr-paddle",
        daemon=True,
    )
    _worker.start()


def _schedule_reload() -> None:
    """Reload paddle after the caller has dropped the worker lock.

    Starting it while that lock is still held deadlocks the warmup,
    which needs the same lock.
    """
    global _reload_running
    with _reload_lock:
        if _reload_running:
            return
        _reload_running = True

    def _run() -> None:
        global _reload_running
        try:
            # The killed worker's pages are still mapped for a moment.
            # Loading PP-OCRv5 on top of that is what swaps the box
            # until only a reboot recovers it.
            time.sleep(1.5)
            _load_models(force=True)
        finally:
            with _reload_lock:
                _reload_running = False

    threading.Thread(target=_run, name="ocr-reload", daemon=True).start()


def _image_png(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def run_one(
    img: Image.Image,
    timeout_sec: float = PADDLE_TIMEOUT_SEC,
    allow_reload: bool = True,
    det_limit: int = 0,
) -> tuple[list[tuple[float, str, float]], bool]:
    """Run one paddle pass. On timeout or crash, kill the worker.

    The old thread kept predicting after the HTTP call had already
    failed, and that leftover run is what froze the machine. The
    parent and the model are different processes, so the timeout can
    still run and SIGKILL the scan.
    """
    global _models_ready, _job_seq
    need_reload = False
    with _worker_guard:
        proc = _worker
        job_q = _job_q
        res_q = _res_q
        if proc is None or not proc.is_alive() or job_q is None or res_q is None:
            _models_ready = False
            need_reload = allow_reload
            outcome: tuple[list[tuple[float, str, float]], bool] = ([], True)
        else:
            _job_seq += 1
            job_id = _job_seq
            outcome = ([], True)
            try:
                job_q.put((job_id, _image_png(img), int(det_limit or 0)))
            except Exception as exc:
                print(f"[guild-ocr] paddle submit failed: {exc}", flush=True)
                _stop_worker()
                _models_ready = False
                need_reload = allow_reload
            else:
                deadline = time.time() + timeout_sec
                finished = False
                while time.time() < deadline:
                    if not proc.is_alive():
                        print("[guild-ocr] paddle worker died", flush=True)
                        _stop_worker()
                        _models_ready = False
                        need_reload = allow_reload
                        finished = True
                        break
                    try:
                        got_id, rows, err = res_q.get(timeout=0.2)
                    except Empty:
                        continue
                    if got_id != job_id:
                        continue
                    if err:
                        print(f"[guild-ocr] paddle failed: {err}", flush=True)
                        outcome = ([], False)
                    else:
                        outcome = (rows, False)
                    finished = True
                    break
                if not finished:
                    print("[guild-ocr] paddle timed out; killing worker", flush=True)
                    _stop_worker()
                    _models_ready = False
                    need_reload = allow_reload
    if need_reload:
        _schedule_reload()
    return outcome


def run_lines(
    images: list[Image.Image],
    timeout_sec: float = 10.0,
    budget_sec: float = 7.0,
) -> tuple[list[tuple[float, str, float]], bool]:
    """Recognize already-cut name lines. One job, no document detection.

    The worker stops itself when the budget is gone and returns the
    names it has. This call does not kill or reload the model: that
    reload is what froze the site.
    """
    global _job_seq
    pngs = [_image_png(img) for img in images]
    if not pngs:
        return [], False
    with _worker_guard:
        proc = _worker
        job_q = _job_q
        res_q = _res_q
        if proc is None or not proc.is_alive() or job_q is None or res_q is None:
            print("[guild-ocr] line rec skipped; worker not ready", flush=True)
            return [], False
        _job_seq += 1
        job_id = _job_seq
        try:
            job_q.put(("lines", job_id, pngs, float(budget_sec)))
        except Exception as exc:
            print(f"[guild-ocr] line rec submit failed: {exc}", flush=True)
            return [], False
        deadline = time.time() + timeout_sec
        while time.time() < deadline:
            if not proc.is_alive():
                print("[guild-ocr] paddle worker died during line rec", flush=True)
                return [], False
            try:
                got_id, rows, err = res_q.get(timeout=0.2)
            except Empty:
                continue
            if got_id != job_id:
                continue
            if err:
                print(f"[guild-ocr] line rec failed: {err}", flush=True)
                return [], False
            return rows, False
    # The worker is still inside a line. Leave it running. Killing it
    # and reloading PP-OCRv5 is how a long list swapped the machine.
    print("[guild-ocr] line rec still running; not killing the worker", flush=True)
    return [], True


def _looks_like_name(text: str) -> bool:
    compact = re.sub(r"\s+", "", text)
    cjk = re.sub(r"[^\u4e00-\u9fff]", "", compact)
    if len(cjk) >= 2:
        return True
    latin = re.sub(r"[^A-Za-z0-9]", "", compact)
    return bool(re.fullmatch(r"[A-Za-z][A-Za-z0-9]{1,15}", latin))


def crop_name_ink(img: Image.Image) -> Image.Image:
    """Trim empty dark padding so leftover Paddle stays on the glyphs."""
    import numpy as np

    gray = np.array(img.convert("L"))
    ink = gray >= 70
    if float(ink.mean()) < 0.004:
        return img
    ys, xs = np.where(ink)
    pad = 6
    box = (
        max(0, int(xs.min()) - pad),
        max(0, int(ys.min()) - pad),
        min(img.width, int(xs.max()) + 1 + pad),
        min(img.height, int(ys.max()) + 1 + pad),
    )
    cropped = img.crop(box)
    if cropped.width < 8 or cropped.height < 8:
        return img
    return cropped


def _stack_bands(bands: list[Image.Image]) -> Image.Image:
    if len(bands) == 1:
        return bands[0]
    width = max(band.width for band in bands)
    gap = 8
    height = sum(band.height for band in bands) + gap * (len(bands) - 1)
    out = Image.new("RGB", (width, height), (11, 15, 19))
    y = 0
    for band in bands:
        out.paste(band, (0, y))
        y += band.height + gap
    return out


def downscale_for_paddle(
    img: Image.Image,
    max_edge: int = PADDLE_MAX_EDGE,
) -> Image.Image:
    width, height = img.size
    longest = max(width, height)
    if longest <= max_edge:
        return img
    scale = max_edge / longest
    return img.resize(
        (max(1, int(width * scale)), max(1, int(height * scale))),
        Image.Resampling.BILINEAR,
    )


def leftover_paddle_attempts(img: Image.Image) -> list[Image.Image]:
    """Ordinary leftover rows are tiny and dark. Invert once; never upscale."""
    import numpy as np

    fitted = downscale_for_paddle(crop_name_ink(img))
    gray = fitted.convert("L")
    mean = float(np.array(gray).mean())
    if mean >= 120:
        return [fitted]
    inverted = ImageOps.invert(gray)
    sharp = ImageEnhance.Contrast(inverted).enhance(2.2)
    return [sharp.convert("RGB")]


def run_paddle_for_text(img: Image.Image) -> list[tuple[float, str, float]]:
    rows: list[tuple[float, str, float]] = []
    for attempt in leftover_paddle_attempts(img):
        extra, timed_out = run_one(attempt, timeout_sec=LEFTOVER_PADDLE_TIMEOUT_SEC)
        rows.extend(extra)
        if timed_out:
            break
        if extra:
            break
    return rows


def merge_rows(rows: list[tuple[float, str, float]]) -> list[str]:
    rows.sort(key=lambda row: (row[0], -row[2]))
    seen: set[str] = set()
    lines: list[str] = []
    for _y, text, _score in rows:
        key = re.sub(r"\s+", "", text)
        if not key or key in seen:
            continue
        seen.add(key)
        lines.append(text)
    return lines


def _norm_line(text: str) -> str:
    return re.sub(r"\s+", "", text)


def _paddle_redundant(text: str, ornate: list[str]) -> bool:
    key = _norm_line(text)
    if not key:
        return True
    for name in ornate:
        other = _norm_line(name)
        if not other:
            continue
        if key == other or key in other or other in key:
            return True
        if len(key) >= 4 and len(other) >= 4:
            shared = sum(1 for ch in key if ch in other)
            if shared / max(len(key), len(other)) >= 0.5:
                return True
    return False


def recognize_images(images: list[str]) -> dict[str, Any]:
    from ornate_names import (
        MIN_SCORE,
        ORNATE_FONT_SCORE,
        best_ornate_match,
        load_templates,
        split_rows,
    )

    templates = load_templates()
    ornate: list[str] = []
    rows: list[tuple[float, str, float]] = []
    deadline = time.time() + RECOGNIZE_DEADLINE_SEC
    for raw in images[:MAX_IMAGES]:
        img = decode_image(raw)
        bands = split_rows(img) or [img]
        leftover: list[Image.Image] = []
        for band in bands:
            # One template pass per row. recognize_ornate_image would
            # split + match, then leftover rows used to match again.
            name, score = best_ornate_match(band, templates)
            if name and score >= MIN_SCORE:
                ornate.append(name)
                continue
            if score >= ORNATE_FONT_SCORE:
                continue
            leftover.append(band)
        if leftover and time.time() < deadline:
            cropped = [crop_name_ink(band) for band in leftover]
            rows.extend(run_paddle_for_text(_stack_bands(cropped)))
    paddle_lines = [
        line for line in merge_rows(rows) if not _paddle_redundant(line, ornate)
    ]
    seen: set[str] = set()
    lines: list[str] = []
    for text in ornate + paddle_lines:
        key = _norm_line(text)
        if not key or key in seen:
            continue
        seen.add(key)
        lines.append(text)
    return {
        "ok": True,
        "text": "\n".join(lines),
        "lines": lines,
        "engine": "paddleocr+ornate" if ornate else "paddleocr",
    }


def recognize_plain_images(
    images: list[str],
    max_edge: int = 480,
    timeout_sec: float = 8.0,
) -> dict[str, Any]:
    """Boss names and clock times are ordinary UI text.

    One crop and one paddle pass. If that pass does not return, the
    worker is killed and this call fails instead of pinning the CPU.
    """
    rows: list[tuple[float, str, float]] = []
    timed_out = False
    for raw in images[:1]:
        img = downscale_for_paddle(decode_image(raw), max_edge=max_edge)
        extra, timed_out = run_one(img, timeout_sec=timeout_sec)
        rows.extend(extra)
        if timed_out:
            break
    if timed_out and not rows:
        return {
            "ok": False,
            "error": "识别超时，请再试一次",
            "text": "",
            "lines": [],
            "engine": "paddleocr",
        }
    lines = merge_rows(rows)
    return {
        "ok": True,
        "text": "\n".join(lines),
        "lines": lines,
        "engine": "paddleocr",
    }


def _resize_name_height(img: Image.Image, target_h: int) -> Image.Image:
    """Put a boxed name near the height Paddle reads reliably."""
    target_h = max(32, min(128, int(target_h)))
    scale = target_h / max(1, img.height)
    scale = max(0.25, min(4.0, scale))
    if abs(scale - 1.0) < 0.08:
        return img
    width = max(1, int(round(img.width * scale)))
    height = max(1, int(round(img.height * scale)))
    return img.resize((width, height), Image.Resampling.LANCZOS)


# A boxed name column is cut into rows about this tall, then one Paddle
# pass reads the stack. The old path sent the whole column (often 640px
# on the long side). That pass ran past the timeout, the worker was
# killed, and reloading PP-OCRv5 on top of it swapped the machine.
# 56px keeps a dim name readable. Six of those plus the gaps stay
# under the detector limit, so a long list is several short passes
# instead of one smear of the whole column.
PARTICIPANT_ROW_H = 56
PARTICIPANT_ROW_MAX_W = 480
PARTICIPANT_DET_LIMIT = 480
PARTICIPANT_CALL_TIMEOUT = 6.5
PARTICIPANT_DEADLINE = 14.0
PARTICIPANT_PLATE_ROWS = 6
PARTICIPANT_PLATE_ROWS_WIDE = 3
# A name line for the recognizer only. Detection is not run on these.
PARTICIPANT_LINE_H = 48
PARTICIPANT_LINE_MAX_W = 480
PARTICIPANT_LINE_PAD_W = 384
PARTICIPANT_LINE_BATCH = 8
PARTICIPANT_LINE_MAX = 80
# A name column wider or taller than this is reduced before it is cut.
# The full pixels never go to a detector.
PARTICIPANT_COLUMN_MAX_PIXELS = 1_500_000
# One recognizer batch for the whole column. Measured at about 5s for
# 45 names. Stay under the 18s HTTP limit, and never kill the worker:
# reloading the model is what froze the site.
PARTICIPANT_LINE_BUDGET = 12.0
PARTICIPANT_LINE_WAIT = 16.0


def _crushed_name_column(img: Image.Image) -> bool:
    """A whole name column shrunk to one line height.

    The old page did this first and stopped when the stub returned any
    text. A 42×96 stub of six names comes back empty or as ASNT8 / 针果面,
    and enlarging that stub does not bring the glyphs back. A real
    single name is wider than it is tall.
    """
    from ornate_names import split_rows

    width, height = img.size
    if height < 64 or height > 160 or width > 80 or width >= height:
        return False
    return len(split_rows(img)) < 2


def _fit_participant_row(band: Image.Image) -> Image.Image | None:
    row = crop_name_ink(band)
    if row.width < 8 or row.height < 8:
        return None
    row = _resize_name_height(row, PARTICIPANT_ROW_H)
    if row.width > PARTICIPANT_ROW_MAX_W:
        scale = PARTICIPANT_ROW_MAX_W / row.width
        row = row.resize(
            (PARTICIPANT_ROW_MAX_W, max(20, int(round(row.height * scale)))),
            Image.Resampling.BILINEAR,
        )
    return row


def _slice_unread_column(img: Image.Image) -> list[Image.Image]:
    """Cut a column the row splitter could not separate.

    One plate of the whole list is what used to hit the detector limit
    and come back empty. Short strips still fit in one pass each.
    """
    _width, height = img.size
    window = 420
    plates: list[Image.Image] = []
    y = 0
    while y < height and len(plates) < 8:
        bottom = min(height, y + window)
        piece = img.crop((0, y, img.width, bottom))
        plates.append(downscale_for_paddle(piece, PARTICIPANT_DET_LIMIT))
        if bottom >= height:
            break
        y = bottom
    return plates


def _collect_name_bands(img: Image.Image, split_rows) -> list[Image.Image]:
    """Split at native size. A long list is then read a window at a time.

    Shrinking the long side first collapses the gaps, the splitter
    returns one band, and the fallback used to send that whole column
    as a single 480px plate.
    """
    bands = split_rows(img)
    if len(bands) >= 2:
        return bands
    width, height = img.size
    if height < max(int(width * 1.15), 420):
        return bands
    window = 900
    collected: list[Image.Image] = []
    y = 0
    while y < height and len(collected) < 80:
        bottom = min(height, y + window)
        piece = img.crop((0, y, width, bottom))
        got = split_rows(piece)
        collected.extend(got if got else [piece])
        if bottom >= height:
            break
        y = bottom
    return collected


def _line_for_rec(band: Image.Image) -> Image.Image | None:
    """One name, recognizer height, dark text on white. No detector involved."""
    import numpy as np

    row = crop_name_ink(band)
    if row.width < 8 or row.height < 8:
        return None
    row = _resize_name_height(row, PARTICIPANT_LINE_H)
    if row.width > PARTICIPANT_LINE_MAX_W:
        scale = PARTICIPANT_LINE_MAX_W / row.width
        row = row.resize(
            (PARTICIPANT_LINE_MAX_W, max(24, int(round(row.height * scale)))),
            Image.Resampling.BILINEAR,
        )
    gray = row.convert("L")
    if float(np.mean(np.array(gray))) < 140:
        gray = ImageOps.invert(gray)
        gray = ImageEnhance.Contrast(gray).enhance(1.5)
    return gray.convert("RGB")


def _fit_name_column(img: Image.Image) -> Image.Image:
    """Shrink a long screenshot before row cutting. Recognition stays on the lines."""
    width, height = img.size
    scale = 1.0
    if width > PARTICIPANT_LINE_MAX_W:
        scale = min(scale, PARTICIPANT_LINE_MAX_W / width)
    pixels = width * height * scale * scale
    if pixels > PARTICIPANT_COLUMN_MAX_PIXELS:
        scale *= (PARTICIPANT_COLUMN_MAX_PIXELS / pixels) ** 0.5
    if scale >= 0.999:
        return img
    return img.resize(
        (max(1, int(width * scale)), max(1, int(height * scale))),
        Image.Resampling.BILINEAR,
    )


def participant_line_images(img: Image.Image) -> list[Image.Image]:
    """Cut a name column into lines. Short lists and long lists use this."""
    from ornate_names import split_rows

    img = _fit_name_column(img)
    if _crushed_name_column(img):
        return []
    bands = _collect_name_bands(img, split_rows)
    if not bands:
        bands = [img]
    lines: list[Image.Image] = []
    for band in bands[:PARTICIPANT_LINE_MAX]:
        line = _line_for_rec(band)
        if line is not None:
            lines.append(line)
    return lines


def prepare_participant_plates(img: Image.Image) -> list[Image.Image]:
    """One small plate per handful of name rows. No plate means do not call Paddle."""
    from ornate_names import split_rows

    if _crushed_name_column(img):
        return []
    bands = _collect_name_bands(img, split_rows)
    if len(bands) < 2:
        fitted = crop_name_ink(img)
        height = fitted.height
        # A column whose rows did not separate. Cut it into short
        # strips — never squash the whole column down to one line
        # or one 480px plate.
        if height > max(fitted.width * 1.15, 180):
            return _slice_unread_column(fitted)
        if height < 36:
            fitted = _resize_name_height(fitted, 64)
        elif height > 96:
            fitted = _resize_name_height(fitted, 72)
        return [fitted]

    rows: list[Image.Image] = []
    for band in bands:
        fitted = _fit_participant_row(band)
        if fitted is not None:
            rows.append(fitted)
    if len(rows) < 2:
        if img.height > max(img.width * 1.15, 180):
            return _slice_unread_column(crop_name_ink(img))
        return [downscale_for_paddle(img, PARTICIPANT_DET_LIMIT)]
    # A name column is narrow. A party grid row is wide and holds
    # several names, so those plates stay shorter. Either way one
    # pass stays under the detector limit.
    wide = max(row.width for row in rows) >= PARTICIPANT_ROW_MAX_W
    chunk = PARTICIPANT_PLATE_ROWS_WIDE if wide else PARTICIPANT_PLATE_ROWS
    plates: list[Image.Image] = []
    for start in range(0, len(rows), chunk):
        plates.append(_stack_bands(rows[start : start + chunk]))
    return plates


def recognize_participant_box(images: list[str]) -> dict[str, Any]:
    """Boxed participant names are ordinary UI text, not ornate glyphs.

    The column is cut into lines here, then only the small recognizer runs.
    A short list and a long list are the same kind of call. This path
    does not use the big model: a timeout there kills the worker, and
    reloading that model is what reboots the machine.
    """
    rows: list[tuple[float, str, float]] = []
    timed_out = False
    order = 0.0
    for raw in images[:2]:
        img = decode_image(raw)
        lines = participant_line_images(img)
        if not lines:
            continue
        print(
            f"[guild-ocr] participant {img.size[0]}x{img.size[1]} "
            f"-> {len(lines)} line(s)",
            flush=True,
        )
        try:
            extra = _recognize_tiny_lines(lines)
        except Exception as exc:
            # Do not fall through to the big model. That worker is killed
            # on timeout, and reloading it is what reboots the machine.
            print(f"[guild-ocr] tiny name lines failed: {exc}", flush=True)
            return {
                "ok": False,
                "error": "识别暂时失败，请稍后再试",
                "text": "",
                "lines": [],
                "engine": "paddleocr",
            }
        timed_out = False
        for y, text, score in extra:
            rows.append((order + y, text, score))
        order += 100000.0
        if rows or timed_out:
            break
    if timed_out and not rows:
        return {
            "ok": False,
            "error": "识别超时，请再试一次",
            "text": "",
            "lines": [],
            "engine": "paddleocr",
        }
    lines = merge_rows(rows)
    return {
        "ok": True,
        "text": "\n".join(lines),
        "lines": lines,
        "engine": "paddleocr",
    }


def _cap_ocr_box(img: Image.Image, max_w: int, max_h: int) -> Image.Image:
    """Shrink a user-drawn box. Phone and desktop screenshots both arrive huge."""
    scale = min(1.0, max_w / max(1, img.width), max_h / max(1, img.height))
    if scale >= 0.999:
        return img
    return img.resize(
        (max(1, int(img.width * scale)), max(1, int(img.height * scale))),
        Image.Resampling.BILINEAR,
    )


def _enlarge_short_name(img: Image.Image) -> Image.Image:
    """A world nameplate is often ~20px tall after the box is drawn.

    Grow it once so the glyphs are readable. Still capped, still one pass.
    """
    img = _cap_ocr_box(img, 720, 220)
    if img.height >= 36 or img.height < 8:
        return img
    scale = min(3.0, 72 / img.height, 720 / max(1, img.width))
    if scale <= 1.05:
        return img
    return img.resize(
        (max(1, int(round(img.width * scale))), max(1, int(round(img.height * scale)))),
        Image.Resampling.LANCZOS,
    )


def recognize_leaderboard_box(images: list[str], *, power: bool) -> dict[str, Any]:
    """One small crop for a combat-power number or a character name.

    These used to fall through to the full roster scan. A loose box on a
    phone photo is millions of pixels; that pass ran until the worker was
    killed and the model reload froze the site. Digits skip the ornate
    matcher. A name may match the ornate font on the already-small crop,
    then one short Paddle pass.
    """
    rows: list[tuple[float, str, float]] = []
    timed_out = False
    for raw in images[:1]:
        img = decode_image(raw)
        if power:
            # A tight box on a 1024-wide shot is often ~12px tall.
            # Grow it the same way a name plate grows, then one plain pass.
            img = _enlarge_short_name(img)
        else:
            img = _enlarge_short_name(img)
            from ornate_names import MIN_SCORE, best_ornate_match, load_templates

            name, score = best_ornate_match(img, load_templates())
            if name and score >= MIN_SCORE:
                return {
                    "ok": True,
                    "text": name,
                    "lines": [name],
                    "engine": "ornate",
                }
        print(
            f"[guild-ocr] leaderboard {'power' if power else 'name'} "
            f"{img.size[0]}x{img.size[1]}",
            flush=True,
        )
        if power:
            plate = downscale_for_paddle(img)
            extra, timed_out = run_one(plate, timeout_sec=6.0)
        else:
            plate = leftover_paddle_attempts(img)[0]
            extra, timed_out = run_one(plate, timeout_sec=6.0, det_limit=480)
        rows.extend(extra)
        if timed_out:
            break
    if timed_out and not rows:
        return {
            "ok": False,
            "error": "识别超时，请把框再缩小一点后重试",
            "text": "",
            "lines": [],
            "engine": "paddleocr",
        }
    lines = merge_rows(rows)
    return {
        "ok": True,
        "text": "\n".join(lines),
        "lines": lines,
        "engine": "paddleocr",
    }


def recognize_item_name_images(images: list[str]) -> dict[str, Any]:
    """Auction tooltip titles are already cropped. Skip ornate roster matching."""
    rows: list[tuple[float, str, float]] = []
    deadline = time.time() + RECOGNIZE_DEADLINE_SEC
    for raw in images[:1]:
        if time.time() >= deadline:
            break
        img = decode_image(raw)
        extra, timed_out = run_one(downscale_for_paddle(img))
        rows.extend(extra)
        if timed_out:
            break
    lines = merge_rows(rows)
    return {
        "ok": True,
        "text": "\n".join(lines),
        "lines": lines,
        "engine": "paddleocr",
    }


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt: str, *args: Any) -> None:
        print(f"[guild-ocr] {self.address_string()} {fmt % args}", flush=True)

    def _send(self, code: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        path = self.path.split("?", 1)[0].rstrip("/") or "/"
        if path in {"/health", "/ocr/health"}:
            self._send(
                200,
                {
                    "ok": True,
                    "service": "guild-ocr",
                    "engine": "paddleocr",
                    "ready": _models_ready,
                    "error": _models_error or None,
                },
            )
            return
        self._send(404, {"ok": False, "error": "not found"})

    def do_POST(self) -> None:
        path = self.path.split("?", 1)[0].rstrip("/") or "/"
        if path not in {"/ocr/recognize", "/ocr/power", "/ocr/name"}:
            self._send(404, {"ok": False, "error": "not found"})
            return
        length = int(self.headers.get("Content-Length") or 0)
        if length > 3_000_000:
            self._send(413, {"ok": False, "error": "payload too large"})
            return
        if _models_error:
            self.rfile.read(length)
            self._send(503, {"ok": False, "error": f"识别模型加载失败：{_models_error}"})
            return
        if not _models_ready:
            self.rfile.read(length)
            self._send(503, {"ok": False, "error": "识别模型加载中，请稍等再试"})
            return
        # One scan at a time. Reject before decoding so a second click
        # does not stack JSON and ornate matching on top of Paddle.
        if not _recognize_lock.acquire(blocking=False):
            self.rfile.read(length)
            self._send(503, {"ok": False, "error": BUSY_ERROR})
            return
        started = time.time()
        try:
            try:
                body = json.loads(self.rfile.read(length) or b"{}")
            except Exception:
                self._send(400, {"ok": False, "error": "invalid json"})
                return
            images = list(body.get("images") or [])
            if body.get("image"):
                images.insert(0, body["image"])
            if body.get("imageData"):
                images.insert(0, body["imageData"])
            images = [str(v) for v in images if v]
            if not images:
                self._send(400, {"ok": False, "error": "missing image"})
                return
            task = str(body.get("task") or "general")
            if task == "participant_names":
                result = recognize_participant_box(images)
            elif task == "auction_item_name":
                result = recognize_item_name_images(images)
            elif task == "boss_name":
                result = recognize_plain_images(
                    images, max_edge=360, timeout_sec=8.0
                )
            elif task == "boss_time":
                result = recognize_plain_images(
                    images, max_edge=480, timeout_sec=8.0
                )
            elif task == "leaderboard_power":
                result = recognize_leaderboard_box(images, power=True)
            elif task == "leaderboard_name":
                result = recognize_leaderboard_box(images, power=False)
            else:
                result = recognize_images(images)
            result["ms"] = int((time.time() - started) * 1000)
            result["task"] = task
            code = 200 if result.get("ok", True) else 503
            self._send(code, result)
        except Exception as exc:
            self._send(500, {"ok": False, "error": f"ocr failed: {exc}"})
        finally:
            _recognize_lock.release()


def _load_models(force: bool = False) -> None:
    global _models_ready, _models_error
    with _load_lock:
        if not force and (_models_ready or _models_error):
            return
        _models_error = ""
        _models_ready = False
        print("[guild-ocr] loading PaddleOCR models…", flush=True)
        try:
            _stop_worker()
            _start_worker()
            _rows, timed_out = run_one(
                Image.new("RGB", (96, 32), (20, 24, 28)),
                timeout_sec=90.0,
                allow_reload=False,
            )
            if timed_out:
                raise RuntimeError("warmup timed out")
            try:
                _recognize_tiny_lines(
                    [Image.new("RGB", (160, 48), (255, 255, 255))]
                )
            except Exception as exc:
                print(f"[guild-ocr] tiny name recognizer not warmed: {exc}", flush=True)
            _models_ready = True
            print("[guild-ocr] models ready", flush=True)
        except Exception as exc:
            _models_error = str(exc)
            _stop_worker()
            print(f"[guild-ocr] model load failed: {exc}", flush=True)


def _selftest_kill() -> None:
    """A worker that ignores the job must die, and the call must return."""
    os.environ["GUILD_OCR_WORKER_SLEEP"] = "1"
    _start_worker()
    proc = _worker
    assert proc is not None and proc.is_alive()
    started = time.time()
    rows, timed_out = run_one(
        Image.new("RGB", (32, 16), (0, 0, 0)),
        timeout_sec=1.0,
        allow_reload=False,
    )
    elapsed = time.time() - started
    alive = proc.is_alive()
    _stop_worker()
    if rows or not timed_out or alive or elapsed > 6:
        raise SystemExit(
            f"kill selftest failed rows={rows} timed_out={timed_out} "
            f"alive={alive} elapsed={elapsed:.2f}"
        )
    print(f"[guild-ocr] kill selftest ok in {elapsed:.2f}s", flush=True)


def main() -> None:
    threading.Thread(target=_load_models, name="ocr-load", daemon=True).start()
    print(f"[guild-ocr] listening on http://{HOST}:{PORT}", flush=True)
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()


if __name__ == "__main__":
    if os.environ.get("GUILD_OCR_SELFTEST") == "kill":
        _selftest_kill()
    else:
        main()
