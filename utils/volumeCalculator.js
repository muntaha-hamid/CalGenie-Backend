const foodShapes = require('../data/foodShapes.json');
const foodShapesByName = {};
for (const [key, value] of Object.entries(foodShapes)) {
  if (value && value.name) {
    foodShapesByName[value.name] = value;
    // Also support underscore variant: "udon noodle" → "udon_noodle"
    foodShapesByName[value.name.replace(/ /g, '_')] = value;
  }
}
/**
 * Converts relative MiDaS depth to real-world depth in mm.
 * Added resolution scaling to handle resized images.
 */
function toRealDepthMm(relativeDepth, calibration, currentImgWidth) {
  if (!isFinite(relativeDepth) || relativeDepth <= 0) return 500;

  const safeCurrentImgWidth = (currentImgWidth && isFinite(currentImgWidth)) ? currentImgWidth : (calibration.imageWidth || 3000);
  const calibWidth = calibration.imageWidth || safeCurrentImgWidth;
  const resolutionScale = (calibWidth > 0) ? (safeCurrentImgWidth / calibWidth) : 1;
  
  let calibrationDepthMm = 500;
  if (calibration.pixelsPerMmAtCalibration && calibration.pixelsPerMmAtCalibration > 0) {
    // FIX: Using the original focalLengthPx because pixelsPerMmAtCalibration was captured at the original resolution.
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
  const w = wMm / 10; const h = hMm / 10; const d = dMm / 10;

  switch (shape.shape) {
    case 'ellipsoid': {
      const rw = w / 2;
      const rh = h / 2;
      const rd = d / 2;
      return (4 / 3) * Math.PI * rw * rh * rd;
    }
    case 'cylinder': {
      const r1 = w / 2;
      const r2 = h / 2;
      const effectiveD = d * (shape.heightRatio || 1.0);
      return Math.PI * r1 * r2 * effectiveD;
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
    default: return w * h * d * 0.5;
  }
}

function computeIoU(a, b) {
  const x1 = Math.max(a.x, b.x); const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w); const y2 = Math.min(a.y + a.h, b.y + b.h);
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
 * Main function: Now accepts currentImgWidth to fix resolution scaling bugs.
 */
function estimateVolume(bbox, depthInfo, calibration, foodClass, currentImgWidth, overridePixelsPerMm = null) {
  // const shape = foodShapes[foodClass] ?? foodShapes['default'];
  const shape = foodShapesByName[foodClass] ?? foodShapes['default'];

  if (!bbox || typeof bbox.w !== 'number' || typeof bbox.h !== 'number') {
    throw new Error('Invalid bbox provided to estimateVolume');
  }

  if (!calibration || !calibration.focalLengthPx || !calibration.pixelsPerMmAtCalibration) {
    throw new Error('Invalid calibration data');
  }

  const safeCurrentImgWidth = (currentImgWidth && isFinite(currentImgWidth)) ? currentImgWidth : (calibration.imageWidth || 3000);
  const calibWidth = calibration.imageWidth || safeCurrentImgWidth;
  const resolutionScale = (calibWidth > 0) ? (safeCurrentImgWidth / calibWidth) : 1;
  const adjustedFocalLength = (calibration.focalLengthPx * resolutionScale) || 1;

  const MAX_DEPTH_MM = 1000; // 1 meter cap

  // 1. Correct the depth for the current resolution
  let realDepthMm;
  const hasValidDepth = depthInfo && isFinite(depthInfo.mean_depth) && depthInfo.mean_depth > 0;
  
  // To avoid MiDaS relative depth wild fluctuations between images, set absolute depth to calibration depth.
  realDepthMm = calibration.focalLengthPx / calibration.pixelsPerMmAtCalibration;
  if (!isFinite(realDepthMm) || realDepthMm <= 0) realDepthMm = 500;

  if (!adjustedFocalLength || !isFinite(adjustedFocalLength)) {
    throw new Error("Invalid focal length");
  }

  // 2. Convert pixels to MM using the scaled focal length or reference object scale
  let widthMm, heightMm;
  if (overridePixelsPerMm && isFinite(overridePixelsPerMm) && overridePixelsPerMm > 0) {
    widthMm = bbox.w / overridePixelsPerMm;
    heightMm = bbox.h / overridePixelsPerMm;
  } else {
    // Rely exclusively on resolution-scaled calibration pixels-per-mm 
    // to insulate against wild MiDaS absolute distance shifts
    const currentPixelsPerMm = calibration.pixelsPerMmAtCalibration * resolutionScale;
    widthMm = bbox.w / currentPixelsPerMm;
    heightMm = bbox.h / currentPixelsPerMm;
  }

  if (!isFinite(widthMm) || widthMm < 0) widthMm = bbox.w || 100;
  if (!isFinite(heightMm) || heightMm < 0) heightMm = bbox.h || 100;

  let depthRange = 0;
  if (depthInfo && isFinite(depthInfo.max_depth) && isFinite(depthInfo.min_depth)) {
    depthRange = depthInfo.max_depth - depthInfo.min_depth;
  }
  if (!isFinite(depthRange) || depthRange < 0) depthRange = 0;

  const shapeBasedThickness = Math.min(widthMm, heightMm) * getDefaultDepthFraction(shape);
  
  // Since MiDaS depth predictions are unreliable without a secondary baseline, 
  // rely solely on shape-based physical priors for thickness to prevent "chunky" artifacts.
  let thicknessMm = shapeBasedThickness;

  // 🚨 Clamp thickness to realistic bounds
  const maxThickness = Math.min(widthMm, heightMm); 
  thicknessMm = Math.min(thicknessMm, maxThickness);

  if (!isFinite(thicknessMm) || thicknessMm <= 0) thicknessMm = widthMm * 0.5;

  if (process.env.NODE_ENV !== 'production') {
    console.log('[Volume Debug]', {
      currentImgWidth: safeCurrentImgWidth,
      calibWidth,
      resolutionScale,
      adjustedFocalLength,
      realDepthMm,
      widthMm,
      heightMm,
      thicknessMm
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

module.exports = { estimateVolume, applyOverlapCorrection };