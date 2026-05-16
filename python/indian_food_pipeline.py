import requests
from flask import Flask, request, jsonify
from ultralytics import YOLO
import cv2
import os
import tempfile
import json
import math

app = Flask(__name__)

# Load Model - task='detect' ensures stability
food_model = YOLO('python/best.pt', task='detect')
DEPTH_SERVICE_URL = "http://localhost:8001"

# Load Data files
with open('data/indianFoodCalories.json', 'r') as f: FOOD_CALORIES = json.load(f)
with open('data/indianFoodDensity.json', 'r') as f: FOOD_DENSITY = json.load(f)
with open('data/indianFoodShapes.json', 'r') as f: FOOD_SHAPES = json.load(f)

@app.route('/detect-indian-food', methods=['POST'])
def detect_indian_food():
    if 'image' not in request.files:
        return jsonify({'error': 'No image provided'}), 400

    image_file = request.files['image']
    calibration = json.loads(request.form.get('calibration', '{}'))
    
    with tempfile.NamedTemporaryFile(delete=False, suffix='.jpg') as tmp:
        image_file.save(tmp.name)
        tmp_path = tmp.name

    # --- STEP 1: RESOLUTION COMPENSATION ---
    results = food_model.predict(source=tmp_path, conf=0.45)
    img_h, img_w = results[0].orig_shape
    
    f_saved = calibration.get('focalLengthPx', 800)
    w_cal = calibration.get('calibrationImageWidth', img_w)
    f_adj = f_saved * (img_w / w_cal)

    # --- STEP 2: REAL-WORLD DEPTH CONVERSION ---
    px_mm_ref = calibration.get('pxPerMm', 1.0) 
    d_cal_mm = f_adj / px_mm_ref

    detections = []
    for r in results:
        for box in r.boxes:
            food_name = food_model.names[int(box.cls[0])].lower()
            bbox = box.xyxy[0].tolist()
            x, y, x2, y2 = map(int, bbox)
            w_px, h_px = x2 - x, y2 - y

            # Get Depth Info
            try:
                with open(tmp_path, 'rb') as f:
                    depth_resp = requests.post(
                        f"{DEPTH_SERVICE_URL}/depth/bbox?x={x}&y={y}&w={w_px}&h={h_px}", 
                        files={'file': f}, timeout=5
                    )
                    depth_info = depth_resp.json()
            except:
                depth_info = {'mean_depth': 0.5, 'max_depth': 0.6, 'min_depth': 0.4}
            
            d_mean_food = depth_info.get('mean_depth', 0.5)
            d_mean_cal = calibration.get('meanDepthCal', 0.5)
            d_real_mm = d_mean_food * (d_cal_mm / d_mean_cal)

            # --- STEP 3: REAL-WORLD DIMENSIONS ---
            # If no card is detected, px_mm_ref will be 1.0
            if px_mm_ref != 1.0:
                px_mm_food = f_adj / d_real_mm
            else:
                # Let's try 1.9. This is the "Standard Plate" average.
                px_mm_food = 1.9

            w_mm = w_px / px_mm_food
            h_mm = h_px / px_mm_food

            # --- STEP 4: THICKNESS ESTIMATION ---
            depth_range = depth_info.get('max_depth', 0.6) - depth_info.get('min_depth', 0.4)
            t_method_1 = depth_range * d_real_mm * 0.5
            
            shape_cfg = FOOD_SHAPES.get(food_name, FOOD_SHAPES.get("default", {}))
            shape_type = shape_cfg.get("shape", "frustum")
            
            # Use 0.2 fraction for a flatter, more realistic portion
            f_shape = 0.2
            t_method_2 = min(w_mm, h_mm) * f_shape
            
            # Floor at 15mm (1.5cm) to prevent 40kcal error
            t_mm = max(t_method_1, t_method_2, 20.0)

            # --- STEP 5: SHAPE-AWARE VOLUME ---
            w, h, d = w_mm/10, h_mm/10, t_mm/10 
            r_val = min(w, h) / 2
            volume_cm3 = 0

            if shape_type == "frustum":
                r1 = r_val
                r2 = r1 * shape_cfg.get("topRatio", 0.7)
                volume_cm3 = (1/3) * math.pi * d * (r1**2 + r1*r2 + r2**2)
            elif shape_type == "slab":
                volume_cm3 = w * h * d
            elif shape_type == "ellipsoid":
                ax, ay, az = shape_cfg.get("aspectRatio", [1.0, 1.0, 1.0])
                volume_cm3 = (4/3) * math.pi * (r_val*ax) * (r_val*ay) * (d/2*az)
            else:
                volume_cm3 = w * h * d * 0.5

            # --- STEP 8 & 9: WEIGHT & CALORIES ---
            density = FOOD_DENSITY.get(food_name, 0.9)
            weight_g = max(20, min(800, volume_cm3 * density))
            
            cals_per_100g = FOOD_CALORIES.get(food_name, 150)
            calories = (weight_g / 100) * cals_per_100g

            detections.append({
                'foodName': food_name,
                'calories': round(calories, 2),
                'volume_cm3': round(volume_cm3, 2),
                'weight_g': round(weight_g, 2)
            })

    # FINAL CHECK: This is what you see in the terminal
    for det in detections:
        print(f"RESULT -> {det['foodName']}: {det['calories']} kcal | Weight: {det['weight_g']}g | Volume: {det['volume_cm3']}cm3")

    os.unlink(tmp_path)
    return jsonify({
        'totalCalories': round(sum(d['calories'] for d in detections), 2), 
        'detections': detections
    })

if __name__ == '__main__':
    app.run(host='0.0.0.0', port=5001, debug=False)
