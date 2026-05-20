# unified_food_detector.py
# Unified FastAPI service combining:
#   - Indian Food model  (best.pt       — YOLOv11m, custom Indian classes)
#   - UEC-256 model      (calgenie/best.pt — YOLOv11m, 256 Japanese/general food classes)
#
# On every image upload BOTH models run in parallel.
# All detections are returned; the one with the highest confidence
# is flagged as `is_top_pick: true`.
#
# Drop-in replacement for both the old Flask service (port 5001)
# and the old FastAPI service (port 8002).
# Run:  uvicorn unified_food_detector:app --host 0.0.0.0 --port 8000

import os
import io
import yaml
import asyncio
from concurrent.futures import ThreadPoolExecutor
from typing import Optional

import cv2
import numpy as np
import torch
from PIL import Image
from fastapi import FastAPI, File, UploadFile
from fastapi.responses import JSONResponse
from ultralytics import YOLO

# ─────────────────────────────────────────────────────────────────────────────
# CONFIG  — override with environment variables or edit here
# ─────────────────────────────────────────────────────────────────────────────

INDIAN_MODEL_PATH = os.environ.get("INDIAN_MODEL_PATH", "best.pt")
UEC_MODEL_PATH    = os.environ.get("UEC_MODEL_PATH",    "calgenie/best.pt")
UEC_YAML_PATH     = os.environ.get("UEC_YAML_PATH",     "calgenie/data.yaml")
FOOD_DB_PATH      = os.environ.get("FOOD_DB_PATH",      "calgenie/food_data.json")

# Default Indian confidence threshold increased to 0.50 to suppress overfitted false positives
INDIAN_CONF_THRESH = float(os.environ.get("INDIAN_CONF_THRESH", "0.50"))
UEC_CONF_THRESH    = float(os.environ.get("UEC_CONF_THRESH",    "0.25"))

ENABLE_DEPTH = os.environ.get("ENABLE_DEPTH", "false").lower() == "true"

# ─────────────────────────────────────────────────────────────────────────────
# APP + MODEL LOADING
# ─────────────────────────────────────────────────────────────────────────────

app = FastAPI(title="CalGenie Unified Food Detector")

# ── Indian Food model ─────────────────────────────────────────────────────────
print(f"[Indian]  Loading model from {INDIAN_MODEL_PATH} ...")
try:
    indian_model = YOLO(INDIAN_MODEL_PATH)
    print(f"[Indian]  ✅ Loaded — {len(indian_model.names)} classes")
except Exception as e:
    indian_model = None
    print(f"[Indian]  ❌ Failed to load: {e}")

# ── UEC-256 model ─────────────────────────────────────────────────────────────
print(f"[UEC-256] Loading model from {UEC_MODEL_PATH} ...")
try:
    uec_model = YOLO(UEC_MODEL_PATH)
    print(f"[UEC-256] ✅ Loaded — {len(uec_model.names)} classes")
except Exception as e:
    uec_model = None
    print(f"[UEC-256] ❌ Failed to load: {e}")

# ── UEC class names (from data.yaml, mirrors app.py logic) ───────────────────
uec_class_names: dict = {}
try:
    with open(UEC_YAML_PATH, "r") as f:
        _yaml = yaml.safe_load(f)
        uec_class_names = _yaml.get("names", {})
    print(f"[UEC-256] ✅ Loaded {len(uec_class_names)} class names from {UEC_YAML_PATH}")
except Exception as e:
    print(f"[UEC-256] ⚠️  Could not load data.yaml ({e}) — will fall back to model.names")

# ── Food nutrition DB (optional, from detect.py) ─────────────────────────────
food_db: dict = {}
try:
    import json
    with open(FOOD_DB_PATH, "r") as f:
        food_db = json.load(f)
    print(f"[FoodDB]  ✅ Loaded {len(food_db)} nutrition entries")
except Exception:
    print(f"[FoodDB]  ⚠️  {FOOD_DB_PATH} not found — calorie data unavailable")

# ── Optional MiDaS depth ──────────────────────────────────────────────────────
depth_estimator = None
if ENABLE_DEPTH:
    try:
        from transformers import pipeline as hf_pipeline
        depth_estimator = hf_pipeline(
            task="depth-estimation",
            model="depth-anything/Depth-Anything-V2-Small-hf",
            device=0 if torch.cuda.is_available() else -1,
        )
        print("[Depth]   ✅ MiDaS depth model loaded")
    except Exception as e:
        print(f"[Depth]   ⚠️  Could not load depth model: {e}")

# Thread pool — both models run in separate threads so they're truly parallel
_executor = ThreadPoolExecutor(max_workers=2)

# ─────────────────────────────────────────────────────────────────────────────
# HELPERS
# ─────────────────────────────────────────────────────────────────────────────

def _get_depth_map(pil_image: Image.Image) -> Optional[np.ndarray]:
    """Return a 0-1 normalised depth map, or None if depth is disabled."""
    if depth_estimator is None:
        return None
    result = depth_estimator(pil_image)
    dm = np.array(result["depth"], dtype=np.float32)
    mn, mx = dm.min(), dm.max()
    return (dm - mn) / (mx - mn) if mx - mn > 1e-6 else np.zeros_like(dm)


def _depth_stats(bbox: list, depth_map: np.ndarray, img_shape: tuple) -> dict:
    """
    Extract depth statistics from the bounding box region.
    Returns keys matching VolumeCalculator.js ('mean_depth', 'std_depth', 'min_depth', 'max_depth').
    """
    img_h, img_w = img_shape[:2]
    x1, y1, x2, y2 = [int(b) for b in bbox]
    
    # Clip coordinates to image boundaries to prevent index out of bounds
    x1 = max(0, min(x1, img_w - 1))
    y1 = max(0, min(y1, img_h - 1))
    x2 = max(0, min(x2, img_w))
    y2 = max(0, min(y2, img_h))
    
    dm_resized = cv2.resize(depth_map, (img_w, img_h))
    region = dm_resized[y1:y2, x1:x2]
    if region.size == 0:
        return {
            "mean_depth": 0.5,
            "std_depth":  0.1,
            "min_depth":  0.4,
            "max_depth":  0.6
        }
    return {
        "mean_depth": float(np.mean(region)),
        "std_depth":  float(np.std(region)),
        "min_depth":  float(np.min(region)),
        "max_depth":  float(np.max(region)),
    }


def _nutrition(class_id: int, source: str) -> dict:
    """Look up kcal / density from food_db if available."""
    # UEC-256 uses 1-indexed IDs in food_data.json (matches detect.py logic)
    key = str(class_id + 1) if source == "uec" else str(class_id)
    item = food_db.get(key, {})
    return {
        "kcal_per_100g": item.get("kcal_per_100g"),
        "density":       item.get("density"),
    }


def _run_indian(img_np: np.ndarray, depth_map: Optional[np.ndarray]) -> list:
    """Run Indian food model and return a list of detection dicts."""
    if indian_model is None:
        return []
    results = indian_model.predict(source=img_np, conf=INDIAN_CONF_THRESH, verbose=False)
    detections = []
    for r in results:
        for box in r.boxes:
            cls_id   = int(box.cls[0])
            name     = indian_model.names.get(cls_id, f"indian_{cls_id}")
            conf     = float(box.conf[0])
            bbox     = box.xyxy[0].tolist()  # [x1, y1, x2, y2]
            det = {
                "source":     "indian",
                "food_name":  name,
                "confidence": round(conf, 4),
                "class_id":   cls_id,
                "bbox":       bbox,
                "nutrition":  _nutrition(cls_id, "indian"),
            }
            if depth_map is not None:
                det["depth"] = _depth_stats(bbox, depth_map, img_np.shape)
            detections.append(det)
    return detections


def _run_uec(img_np: np.ndarray, depth_map: Optional[np.ndarray]) -> list:
    """Run UEC-256 model and return a list of detection dicts."""
    if uec_model is None:
        return []
    results = uec_model.predict(source=img_np, conf=UEC_CONF_THRESH, verbose=False)
    detections = []
    for r in results:
        for box in r.boxes:
            cls_id = int(box.cls[0])
            # Robust YAML name lookup supporting both 0-indexed and 1-indexed representations
            name = None
            if uec_class_names:
                name = uec_class_names.get(cls_id) or uec_class_names.get(cls_id + 1)
            if not name:
                name = uec_model.names.get(cls_id, f"uec_{cls_id}")
            
            conf   = float(box.conf[0])
            bbox   = box.xyxy[0].tolist()  # [x1, y1, x2, y2]
            det = {
                "source":     "uec",
                "food_name":  name,
                "confidence": round(conf, 4),
                "class_id":   cls_id,
                "bbox":       bbox,
                "nutrition":  _nutrition(cls_id, "uec"),
            }
            if depth_map is not None:
                det["depth"] = _depth_stats(bbox, depth_map, img_np.shape)
            detections.append(det)
    return detections


def _calculate_iou(box1: list, box2: list) -> float:
    """Calculate Intersection over Union (IoU) of two bounding boxes [x1, y1, x2, y2]."""
    x1 = max(box1[0], box2[0])
    y1 = max(box1[1], box2[1])
    x2 = min(box1[2], box2[2])
    y2 = min(box1[3], box2[3])

    if x2 < x1 or y2 < y1:
        return 0.0

    intersection = (x2 - x1) * (y2 - y1)
    area1 = (box1[2] - box1[0]) * (box1[3] - box1[1])
    area2 = (box2[2] - box2[0]) * (box2[3] - box2[1])
    union = area1 + area2 - intersection

    return intersection / union if union > 0 else 0.0


def _resolve_conflicts(indian_dets: list, uec_dets: list) -> tuple:
    """
    Resolve overlapping bounding boxes between the Indian and UEC models.
    If an Indian detection and a UEC detection overlap significantly (IoU > 0.4):
    We compare their confidences, but apply a deflator factor (default: 0.35) to the
    Indian detection's confidence to counteract its 'boost' (false positive bias).
    """
    # Deflator factor to adjust for the Indian model's confidence bias
    deflator = float(os.environ.get("INDIAN_BOOST_DEFLATOR", "0.35"))

    suppressed_indian_indices = set()
    suppressed_uec_indices = set()

    for i, i_det in enumerate(indian_dets):
        for j, u_det in enumerate(uec_dets):
            iou = _calculate_iou(i_det["bbox"], u_det["bbox"])
            if iou > 0.40:
                # Overlap conflict! Both models detected the same physical object.
                i_conf_adj = i_det["confidence"] * deflator
                u_conf = u_det["confidence"]
                
                print(f"[NMS Conflict] IoU: {iou:.3f} | Indian: '{i_det['food_name']}' (conf: {i_det['confidence']:.3f}, adj: {i_conf_adj:.3f}) vs UEC: '{u_det['food_name']}' (conf: {u_conf:.3f})")

                if u_conf >= i_conf_adj:
                    # Prefer the UEC detection, suppress Indian
                    print(f"  --> KEEP UEC '{u_det['food_name']}', SUPPRESS Indian '{i_det['food_name']}'")
                    suppressed_indian_indices.add(i)
                else:
                    # Prefer the Indian detection, suppress UEC
                    print(f"  --> KEEP Indian '{i_det['food_name']}', SUPPRESS UEC '{u_det['food_name']}'")
                    suppressed_uec_indices.add(j)

    resolved_indian = [det for idx, det in enumerate(indian_dets) if idx not in suppressed_indian_indices]
    resolved_uec = [det for idx, det in enumerate(uec_dets) if idx not in suppressed_uec_indices]

    return resolved_indian, resolved_uec


def _merge_and_rank(indian_dets: list, uec_dets: list) -> list:
    """
    Merge detections from both models.
    • Resolves overlap conflicts between the Indian and UEC models (applying a deflator to Indian boost).
    • The single detection with the highest confidence across BOTH models is flagged `is_top_pick: true`.
    • Detections are sorted by confidence descending.
    """
    resolved_indian, resolved_uec = _resolve_conflicts(indian_dets, uec_dets)
    all_dets = resolved_indian + resolved_uec

    if not all_dets:
        return []

    # Sort by confidence descending
    all_dets.sort(key=lambda d: d["confidence"], reverse=True)

    # Flag the overall winner
    all_dets[0]["is_top_pick"] = True
    for d in all_dets[1:]:
        d["is_top_pick"] = False

    return all_dets


# ─────────────────────────────────────────────────────────────────────────────
# ENDPOINTS
# ─────────────────────────────────────────────────────────────────────────────

@app.post("/predict")
async def predict(file: UploadFile = File(...)):
    """
    Main unified endpoint.
    Runs both models in parallel. Returns ALL detections with bbox as [x1, y1, x2, y2]
    to ensure perfect compatibility with scanningController.js.
    """
    try:
        contents = await file.read()
        pil_img  = Image.open(io.BytesIO(contents)).convert("RGB")
        img_bgr  = cv2.cvtColor(np.array(pil_img), cv2.COLOR_RGB2BGR)
        img_h, img_w = img_bgr.shape[:2]

        # Depth map (shared between both models if enabled)
        depth_map = _get_depth_map(pil_img) if ENABLE_DEPTH else None

        # Run both models in a thread pool so they're truly parallel
        loop = asyncio.get_event_loop()
        indian_future = loop.run_in_executor(_executor, _run_indian, img_bgr, depth_map)
        uec_future    = loop.run_in_executor(_executor, _run_uec,    img_bgr, depth_map)

        indian_dets, uec_dets = await asyncio.gather(indian_future, uec_future)

        detections = _merge_and_rank(indian_dets, uec_dets)

        models_used = []
        if indian_model: models_used.append("indian")
        if uec_model:    models_used.append("uec")

        return {
            "success":      True,
            "top_pick":     detections[0] if detections else None,
            "detections":   detections,
            "image_width":  img_w,
            "image_height": img_h,
            "models_used":  models_used,
        }

    except Exception as e:
        return JSONResponse(status_code=500, content={"success": False, "error": str(e)})


@app.post("/detect-indian-food")
async def detect_indian_food_compat(image: UploadFile = File(...)):
    """
    Backward-compatible endpoint for IndianFoodService.js.
    Mirrors the original /detect-indian-food response shape exactly.
    Converts bbox to object structure {"x", "y", "w", "h"}.
    """
    try:
        contents = await image.read()
        pil_img  = Image.open(io.BytesIO(contents)).convert("RGB")
        img_bgr  = cv2.cvtColor(np.array(pil_img), cv2.COLOR_RGB2BGR)
        img_h, img_w = img_bgr.shape[:2]

        depth_map = _get_depth_map(pil_img) if ENABLE_DEPTH else None

        loop = asyncio.get_event_loop()
        indian_future = loop.run_in_executor(_executor, _run_indian, img_bgr, depth_map)
        uec_future    = loop.run_in_executor(_executor, _run_uec,    img_bgr, depth_map)
        indian_dets, uec_dets = await asyncio.gather(indian_future, uec_future)

        # Build legacy-format detections (original indian_food_pipeline.py shape)
        def _to_legacy(det: dict) -> dict:
            x1, y1, x2, y2 = det["bbox"]
            return {
                "foodName":   det["food_name"],
                "confidence": round(det["confidence"] * 100, 1),
                "source":     det["source"],
                "bbox": {
                    "x": int(x1),
                    "y": int(y1),
                    "w": int(x2 - x1),
                    "h": int(y2 - y1)
                },
                "depthInfo":  det.get("depth"),
                "is_top_pick": det.get("is_top_pick", False),
            }

        all_dets     = _merge_and_rank(indian_dets, uec_dets)
        legacy_dets  = [_to_legacy(d) for d in all_dets]

        return {
            "detections":  legacy_dets,
            "imageWidth":  img_w,
            "imageHeight": img_h,
        }

    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})


@app.get("/health")
async def health():
    return {
        "status": "unified food detector running",
        "indian_model": "loaded" if indian_model else "MISSING",
        "uec_model":    "loaded" if uec_model    else "MISSING",
        "depth":        "enabled" if depth_estimator else "disabled",
        "nutrition_db": f"{len(food_db)} items" if food_db else "not loaded",
    }


# ─────────────────────────────────────────────────────────────────────────────
# ENTRY POINT
# ─────────────────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8002, reload=False)
