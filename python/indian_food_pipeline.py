# indian_food_pipeline.py
# Flask service for Indian food detection + depth estimation
# Called by IndianFoodService.js via HTTP

from flask import Flask, request, jsonify
from ultralytics import YOLO
from transformers import pipeline as hf_pipeline
from PIL import Image
import numpy as np
import cv2
import torch
import json
import os
import tempfile

app = Flask(__name__)

# ── Load models once at startup ──────────────
print("Loading YOLOv11m Indian food model...")
MODEL_PATH = os.environ.get('INDIAN_MODEL_PATH', 'best.pt')
food_model = YOLO(MODEL_PATH)
print("✅ Food model loaded!")

print("Loading MiDaS depth model...")
depth_estimator = hf_pipeline(
    task="depth-estimation",
    model="depth-anything/Depth-Anything-V2-Small-hf",
    device=0 if torch.cuda.is_available() else -1
)
print("✅ Depth model loaded!")

def get_depth_map(image_path):
    """Run MiDaS depth estimation"""
    image = Image.open(image_path).convert('RGB')
    result = depth_estimator(image)
    depth_map = np.array(result['depth'])
    depth_map = (depth_map - depth_map.min()) / (depth_map.max() - depth_map.min())
    return depth_map

def get_depth_info(bbox, depth_map, img_shape):
    """Extract depth statistics from food region"""
    img_h, img_w = img_shape[:2]
    x1, y1, x2, y2 = [int(b) for b in bbox]
    depth_resized = cv2.resize(depth_map, (img_w, img_h))
    region = depth_resized[y1:y2, x1:x2]
    if region.size == 0:
        return {'mean_depth': 0.5, 'std_depth': 0.1,
                'min_depth': 0.4, 'max_depth': 0.6}
    return {
        'mean_depth': float(np.mean(region)),
        'std_depth':  float(np.std(region)),
        'min_depth':  float(np.min(region)),
        'max_depth':  float(np.max(region))
    }

@app.route('/detect-indian-food', methods=['POST'])
def detect_indian_food():
    """
    Main endpoint called by IndianFoodService.js
    Accepts: multipart image + calibration JSON
    Returns: detections with depth info
    """
    try:
        if 'image' not in request.files:
            return jsonify({'error': 'No image provided'}), 400

        # Save uploaded image temporarily
        image_file = request.files['image']
        with tempfile.NamedTemporaryFile(
            delete=False, suffix='.jpg'
        ) as tmp:
            image_file.save(tmp.name)
            tmp_path = tmp.name

        # Get image dimensions
        img_cv = cv2.imread(tmp_path)
        img_h, img_w = img_cv.shape[:2]

        # Run depth estimation
        depth_map = get_depth_map(tmp_path)

        # Run YOLO detection
        results = food_model.predict(
            source=tmp_path, conf=0.45, verbose=False
        )

        detections = []
        for r in results:
            for box in r.boxes:
                food_name  = food_model.names[int(box.cls[0])]
                confidence = float(box.conf[0])
                bbox       = box.xyxy[0].tolist()

                x1, y1, x2, y2 = [int(b) for b in bbox]
                depth_info = get_depth_info(bbox, depth_map, img_cv.shape)

                detections.append({
                    'foodName':   food_name,
                    'confidence': round(confidence * 100, 1),
                    'bbox': {
                        'x': x1, 'y': y1,
                        'w': x2 - x1, 'h': y2 - y1
                    },
                    'depthInfo': depth_info
                })

        # Cleanup temp file
        os.unlink(tmp_path)

        return jsonify({
            'detections': detections,
            'imageWidth':  img_w,
            'imageHeight': img_h
        })

    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/health', methods=['GET'])
def health():
    return jsonify({'status': 'Indian food service running'})

if __name__ == '__main__':
    app.run(host='0.0.0.0', port=5001, debug=False)