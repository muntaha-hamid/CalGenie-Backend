// utils/volumeCalculator.js  (fixed)

// Bug fixed vs original:
//   foodShapesByName was built ONLY from UEC foodShapes.json (numeric-ID keyed with a "name" field).
//   indianFoodShapes.json is keyed DIRECTLY by name, so it was never consulted.
//   Every Indian food fell through to foodShapes['default'] (ellipsoid 1.0×0.8×0.6),
//   ignoring e.g. chapati→slab, biryani→frustum, lassi→cylinder.

const uecFoodShapes = require('../data/foodShapes.json');       // { "1": { name, shape, ... } }
const indianFoodShapes = require('../data/indianFoodShapes.json'); // { "biryani": { shape, ... } }

// ── Build unified name→shapeConfig lookup ──────────────────────────────────────
// Two separate maps so we can check Indian first (higher priority), then UEC.

// UEC: numeric keys with a "name" field
const uecShapesByName = {};
for (const [key, entry] of Object.entries(uecFoodShapes)) {
  if (entry && entry.name) {
    const nameLower = entry.name.toLowerCase();
    uecShapesByName[nameLower] = entry;
    uecShapesByName[nameLower.replace(/ /g, '_')] = entry;
  }
}

// Indian: already keyed by name
const indianShapesByName = {};
for (const [name, entry] of Object.entries(indianFoodShapes)) {
  if (name === 'default') continue;
  const nameLower = name.toLowerCase();
  indianShapesByName[nameLower] = entry;
  indianShapesByName[nameLower.replace(/ /g, '_')] = entry;
}

/**
 * Look up shape config for a food class.
 * Priority: Indian shapes → UEC shapes by name → UEC shapes by numeric ID → default
 */
function getShapeConfig(foodClass) {
  const name = String(foodClass).toLowerCase().trim();
  const nameUnderscore = name.replace(/ /g, '_');

  // 1. Indian shapes (checked first — more specific)
  if (indianShapesByName[name]) return indianShapesByName[name];
  if (indianShapesByName[nameUnderscore]) return indianShapesByName[nameUnderscore];

  // 2. UEC shapes by name
  if (uecShapesByName[name]) return uecShapesByName[name];
  if (uecShapesByName[nameUnderscore]) return uecShapesByName[nameUnderscore];

  // 3. If foodClass is a raw numeric UEC class ID
  if (!isNaN(foodClass) && uecFoodShapes[String(foodClass)]) {
    return uecFoodShapes[String(foodClass)];
  }

  // 4. Fallback
  return indianFoodShapes.default ?? uecFoodShapes.default ?? { shape: 'frustum', topRatio: 0.7 };
}

// ─────────────────────────────────────────────────────────────────────────────
// Everything below is UNCHANGED from original — only getShapeConfig is new
// ─────────────────────────────────────────────────────────────────────────────

function toRealDepthMm(relativeDepth, calibration, currentImgWidth) {
  if (!isFinite(relativeDepth) || relativeDepth <= 0) return 500;

  const safeCurrentImgWidth = (currentImgWidth && isFinite(currentImgWidth))
    ? currentImgWidth
    : (calibration.imageWidth || 3000);
  const calibWidth = calibration.imageWidth || safeCurrentImgWidth;
  const resolutionScale = (calibWidth > 0) ? (safeCurrentImgWidth / calibWidth) : 1;

  let calibrationDepthMm = 500;
  if (calibration.pixelsPerMmAtCalibration && calibration.pixelsPerMmAtCalibration > 0) {
    calibrationDepthMm = calibration.focalLengthPx / calibration.pixelsPerMmAtCalibration;
  }

  const relativeCalibDepth = calibration.relativeDepthAtCalibration || 1;
  const scaleFactor = calibrationDepthMm / relativeCalibDepth;
  const realDepth = relativeDepth * scaleFactor;
  return isFinite(realDepth) && realDepth > 0 ? realDepth : 500;
}

function getDefaultDepthFraction(shape) {
  const fractions = {
    ellipsoid: 0.5, cylinder: 0.6, slab: 0.2,
    hemisphere: 0.5, frustum: 0.4, curved_cylinder: 0.3,
  };
  return fractions[shape.shape] ?? 0.4;
}

function computeVolume(shape, wMm, hMm, dMm) {
  const w = wMm / 10;
  const h = hMm / 10;
  const d = dMm / 10;

  switch (shape.shape) {
    case 'ellipsoid': {
      const [ax, ay, az] = shape.aspectRatio || [1.0, 0.8, 0.6];
      const base = Math.min(w, h) / 2;
      return (4 / 3) * Math.PI * (base * ax) * (base * ay) * (base * az);
    }
    case 'cylinder': {
      const r = Math.min(w, h) / 2;
      const effectiveD = d * (shape.heightRatio || 1.0);
      return Math.PI * r * r * effectiveD;
    }
    case 'slab': {
      return w * h * d;
    }
    case 'hemisphere': {
      const rw = w / 2;
      const rh = h / 2;
      return (2 / 3) * Math.PI * rw * rh * d * (shape.fillFraction || 1.0);
    }
    case 'frustum': {
      const r1 = w / 2;
      const r2 = h / 2;
      const t = shape.topRatio || 0.5;
      const tr1 = r1 * t;
      const tr2 = r2 * t;
      const baseArea = Math.PI * r1 * r2;
      const topArea = Math.PI * tr1 * tr2;
      const effectiveD = d * (shape.heightRatio || 1.0);
      return (1 / 3) * effectiveD * (baseArea + topArea + Math.sqrt(baseArea * topArea));
    }
    case 'curved_cylinder': {
      const r = Math.min(w, h) / 2;
      const len = Math.max(w, h);
      return Math.PI * r * r * len * 0.6;
    }
    default:
      return w * h * d * 0.5;
  }
}

function computeIoU(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  if (x2 < x1 || y2 < y1) return 0;
  const intersection = (x2 - x1) * (y2 - y1);
  return intersection / (a.w * a.h + b.w * b.h - intersection);
}

function applyOverlapCorrection(detections) {
  for (let i = 0; i < detections.length; i++) {
    for (let j = i + 1; j < detections.length; j++) {
      const iou = computeIoU(detections[i].bbox, detections[j].bbox);
      if (iou > 0.3) {
        detections[i].volumeCm3 *= 1 - iou * 0.5;
        detections[j].volumeCm3 *= 1 - iou * 0.5;
      }
    }
  }
  return detections;
}

/**
 * Main volume estimation function — API unchanged, shape lookup now covers Indian food.
 */
function estimateVolume(bbox, depthInfo, calibration, foodClass, currentImgWidth, overridePixelsPerMm = null) {
  // ── FIXED: use unified lookup instead of foodShapesByName (which missed Indian food) ──
  const shape = getShapeConfig(foodClass);

  if (!bbox || typeof bbox.w !== 'number' || typeof bbox.h !== 'number') {
    throw new Error('Invalid bbox provided to estimateVolume');
  }
  if (!calibration || !calibration.focalLengthPx || !calibration.pixelsPerMmAtCalibration) {
    throw new Error('Invalid calibration data');
  }

  const safeCurrentImgWidth = (currentImgWidth && isFinite(currentImgWidth))
    ? currentImgWidth
    : (calibration.imageWidth || 3000);
  const calibWidth = calibration.imageWidth || safeCurrentImgWidth;
  const resolutionScale = (calibWidth > 0) ? (safeCurrentImgWidth / calibWidth) : 1;
  const adjustedFocalLength = (calibration.focalLengthPx * resolutionScale) || 1;

  let currentPixelsPerMm;
  let scale = resolutionScale;

  // Apply depth scaling based on disparity maps if depth statistics are present
  if (depthInfo && calibration.relativeDepthAtCalibration && calibration.relativeDepthAtCalibration > 0) {
    let dFood = depthInfo.mean_raw;
    let dCalib = calibration.relativeDepthAtCalibration;

    // Handle legacy calibrations gracefully (where depthAtCalibration or mean_raw is in normalized [0,1])
    if (dCalib <= 1.0 || dFood === undefined || dFood <= 1.0) {
      dFood = depthInfo.mean_depth !== undefined ? depthInfo.mean_depth : 0.5;
      dCalib = calibration.relativeDepthAtCalibration || 0.5;
      console.log(`[Volume scale] Using normalized depth maps: dFood=${dFood.toFixed(2)}, dCalib=${dCalib.toFixed(2)}`);
    } else {
      console.log(`[Volume scale] Using raw disparity maps: dFood=${dFood.toFixed(1)}, dCalib=${dCalib.toFixed(1)}`);
    }

    if (dCalib > 0 && dFood > 0) {
      // Disparity is inverse depth, so Z_calib/Z_food = d_food/d_calib
      const depthScale = dFood / dCalib;
      // Clamp depth scale between 0.5 and 2.0 to avoid extreme mathematical errors
      const clampedDepthScale = Math.min(2.0, Math.max(0.5, depthScale));
      scale *= clampedDepthScale;
      console.log(`[Volume scale] Applied depthScale: ${depthScale.toFixed(2)} (clamped to ${clampedDepthScale.toFixed(2)})`);
    }
  }

  if (overridePixelsPerMm && isFinite(overridePixelsPerMm) && overridePixelsPerMm > 0) {
    currentPixelsPerMm = overridePixelsPerMm;
  } else {
    currentPixelsPerMm = calibration.pixelsPerMmAtCalibration * scale;
  }

  let widthMm = bbox.w / currentPixelsPerMm;
  let heightMm = bbox.h / currentPixelsPerMm;

  if (!isFinite(widthMm) || widthMm < 0) widthMm = bbox.w || 100;
  if (!isFinite(heightMm) || heightMm < 0) heightMm = bbox.h || 100;

  const shapeBasedThickness = Math.min(widthMm, heightMm) * getDefaultDepthFraction(shape);
  let thicknessMm = shapeBasedThickness;

  // Compute thickness using the raw disparity range of the food object if available
  if (depthInfo && depthInfo.mean_raw > 0 && depthInfo.max_raw !== undefined && depthInfo.min_raw !== undefined) {
    let dMin = depthInfo.min_raw;
    let dMax = depthInfo.max_raw;
    let dMean = depthInfo.mean_raw;

    // Handle legacy calibrations/depth services
    if (calibration.relativeDepthAtCalibration <= 1.0 || dMean <= 1.0) {
      dMin = depthInfo.min_depth !== undefined ? depthInfo.min_depth : 0.4;
      dMax = depthInfo.max_depth !== undefined ? depthInfo.max_depth : 0.6;
      dMean = depthInfo.mean_depth !== undefined ? depthInfo.mean_depth : 0.5;
    }

    const dRange = dMax - dMin;
    if (dMean > 0 && dRange > 0) {
      // Physical distance to food in mm: Z_food = focalLengthPx / pixelsPerMm
      const focalLength = calibration.focalLengthPx * resolutionScale;
      const distanceToFoodMm = focalLength / currentPixelsPerMm;

      // thickness = Z * (d_max - d_min) / d_mean
      const depthMapThickness = distanceToFoodMm * (dRange / dMean);

      // Blend 50% shape-prior and 50% depth-map thickness
      const blendedThickness = 0.5 * shapeBasedThickness + 0.5 * depthMapThickness;

      // Clamp between 0.3x and 1.8x of shape-based thickness to prevent anomalous results
      thicknessMm = Math.min(shapeBasedThickness * 1.8, Math.max(shapeBasedThickness * 0.3, blendedThickness));
      console.log(`[Volume thickness] Prior: ${shapeBasedThickness.toFixed(1)}mm, Measured: ${depthMapThickness.toFixed(1)}mm, Blended: ${thicknessMm.toFixed(1)}mm`);
    }
  }

  // Override thickness directly if shape has an explicit depthFraction (e.g. slab)
  if (shape.depthFraction !== undefined) {
    thicknessMm = Math.min(widthMm, heightMm) * shape.depthFraction;
  }

  // Clamp thickness — can't be thicker than the shorter side
  const maxThickness = Math.min(widthMm, heightMm);
  thicknessMm = Math.min(thicknessMm, maxThickness);
  if (!isFinite(thicknessMm) || thicknessMm <= 0) thicknessMm = widthMm * 0.5;

  if (process.env.NODE_ENV !== 'production') {
    console.log('[Volume Debug]', {
      foodClass,
      shape: shape.shape,
      currentImgWidth: safeCurrentImgWidth,
      calibWidth,
      resolutionScale,
      widthMm: widthMm.toFixed(1),
      heightMm: heightMm.toFixed(1),
      thicknessMm: thicknessMm.toFixed(1),
    });
  }

  const volumeCm3 = computeVolume(shape, widthMm, heightMm, thicknessMm);
  const safeVolume = (isFinite(volumeCm3) && volumeCm3 > 0) ? volumeCm3 : 1;

  return {
    volumeCm3: safeVolume,
    minVolumeCm3: safeVolume * 0.8,
    maxVolumeCm3: safeVolume * 1.2,
    dimensionsMm: {
      width: Math.round(widthMm),
      height: Math.round(heightMm),
      depth: Math.round(thicknessMm),
    },
  };
}

module.exports = { estimateVolume, applyOverlapCorrection, getShapeConfig };