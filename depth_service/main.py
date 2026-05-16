"""
depth_service/main.py

FastAPI microservice that provides:
  POST /depth             — full depth map for an image
  POST /depth/bbox        — depth statistics within a bounding box
  POST /detect-reference  — locate a reference object (rectangle or circle) via OpenCV

Run:
  uvicorn main:app --host 0.0.0.0 --port 8001 --reload

Dependencies:
  pip install fastapi uvicorn torch torchvision timm opencv-python Pillow numpy
"""

from fastapi import FastAPI, UploadFile, File, Query
from fastapi.responses import JSONResponse
import torch
import numpy as np
from PIL import Image
import io
import cv2

app = FastAPI(title="Depth & Calibration Service")

# ── Load MiDaS once at startup ─────────────────────────────────────────────────
# model_type options (trade speed vs accuracy):
#   "MiDaS_small"  — fastest,  least accurate  (recommended for mobile backends)
#   "DPT_Hybrid"   — balanced
#   "DPT_Large"    — slowest,  most accurate
MODEL_TYPE = "MiDaS_small"

midas = torch.hub.load("intel-isl/MiDaS", MODEL_TYPE)
midas.eval()

midas_transforms = torch.hub.load("intel-isl/MiDaS", "transforms")
transform = midas_transforms.small_transform  # matches MiDaS_small

device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
midas.to(device)

print(f"[depth_service] MiDaS model '{MODEL_TYPE}' loaded on {device}")


# ── Helper ──────────────────────────────────────────────────────────────────────

def run_midas(img_np: np.ndarray) -> np.ndarray:
    """Run MiDaS on a numpy HWC RGB image; return normalised depth map (0–1)."""
    input_batch = transform(img_np).to(device)

    with torch.no_grad():
        prediction = midas(input_batch)
        prediction = torch.nn.functional.interpolate(
            prediction.unsqueeze(1),
            size=img_np.shape[:2],
            mode="bicubic",
            align_corners=False,
        ).squeeze()

    depth = prediction.cpu().numpy()
    depth_min, depth_max = depth.min(), depth.max()

    if depth_max - depth_min < 1e-6:
        return np.zeros_like(depth)

    return (depth - depth_min) / (depth_max - depth_min)


def read_image(contents: bytes) -> np.ndarray:
    img = Image.open(io.BytesIO(contents)).convert("RGB")
    return np.array(img)


# ── Endpoints ──────────────────────────────────────────────────────────────────

@app.post("/depth")
async def full_depth_map(file: UploadFile = File(...)):
    """
    Returns the full normalised depth map as a 2D list.
    Mainly for debugging / visualisation.
    """
    img_np = read_image(await file.read())
    depth  = run_midas(img_np)

    return JSONResponse({
        "depth_map":  depth.tolist(),
        "width":      img_np.shape[1],
        "height":     img_np.shape[0],
        "mean_depth": float(depth.mean()),
        "model":      MODEL_TYPE,
    })


@app.post("/depth/bbox")
async def depth_in_bbox(
    file: UploadFile = File(...),
    x:   int = Query(0),
    y:   int = Query(0),
    w:   int = Query(100),
    h:   int = Query(100),
):
    """
    Returns depth statistics (mean, std, min, max) within a bounding box region.
    This is the main endpoint called per YOLO detection.
    """
    img_np = read_image(await file.read())
    depth  = run_midas(img_np)

    # Clamp bbox to image bounds
    img_h, img_w = depth.shape
    x1 = max(0, x)
    y1 = max(0, y)
    x2 = min(img_w, x + w)
    y2 = min(img_h, y + h)

    region = depth[y1:y2, x1:x2]

    if region.size == 0:
        return JSONResponse({"error": "Bounding box is outside image bounds."}, status_code=400)

    return JSONResponse({
        "mean_depth": float(region.mean()),
        "std_depth":  float(region.std()),
        "min_depth":  float(region.min()),
        "max_depth":  float(region.max()),
    })


@app.post("/detect-reference")
async def detect_reference(
    file:           UploadFile = File(...),
    reference_type: str        = Query("credit_card"),
):
    """
    Locates a reference object in the image using OpenCV.

    Supported reference_type values:
      credit_card  — detects the largest rectangle
      a4_paper     — detects the largest rectangle
      coin_1pkr    — detects the largest circle

    Returns:
      { detected: true,  bbox: { x, y, w, h } }
      { detected: false }
    """
    contents = await file.read()
    nparr    = np.frombuffer(contents, np.uint8)
    img      = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
    gray     = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)

    # ── Rectangle detection (credit card / A4 paper) ───────────────────────
    if reference_type in ("credit_card", "a4_paper"):
        blurred  = cv2.GaussianBlur(gray, (5, 5), 0)
        edges    = cv2.Canny(blurred, 50, 150)
        contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

        best      = None
        best_area = 0

        for cnt in contours:
            peri  = cv2.arcLength(cnt, True)
            approx = cv2.approxPolyDP(cnt, 0.02 * peri, True)

            if len(approx) == 4:
                x, y, w, h = cv2.boundingRect(approx)
                area = w * h

                # Filter out tiny noise contours
                if area > 5000 and area > best_area:
                    best_area = area
                    best = {"x": int(x), "y": int(y), "w": int(w), "h": int(h)}

        if not best:
            return JSONResponse({"detected": False})

        return JSONResponse({"detected": True, "bbox": best})

    # ── Circle detection (coin) ────────────────────────────────────────────
    elif reference_type == "coin_1pkr":
        circles = cv2.HoughCircles(
            gray,
            cv2.HOUGH_GRADIENT,
            dp=1,
            minDist=50,
            param1=100,
            param2=30,
            minRadius=20,
            maxRadius=200,
        )

        if circles is None:
            return JSONResponse({"detected": False})

        circles = np.uint16(np.around(circles))
        cx, cy, r = circles[0][0]

        return JSONResponse({
            "detected": True,
            "bbox": {
                "x": int(cx - r),
                "y": int(cy - r),
                "w": int(2 * r),
                "h": int(2 * r),
            },
        })

    else:
        return JSONResponse(
            {"error": f"Unknown reference_type '{reference_type}'."},
            status_code=400,
        )