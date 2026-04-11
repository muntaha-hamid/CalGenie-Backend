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
  
  const adjustedFocalLength = (calibration.focalLengthPx * resolutionScale) || 1;

  let calibrationDepthMm = 500;
  if (calibration.pixelsPerMmAtCalibration && calibration.pixelsPerMmAtCalibration > 0) {
    calibrationDepthMm = adjustedFocalLength / calibration.pixelsPerMmAtCalibration;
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
      const [ax, ay, az] = shape.aspectRatio;
      const r = Math.min(w, h) / 2;
      return (4 / 3) * Math.PI * (r * ax) * (r * ay) * (r * az);
    }
    case 'cylinder': {
      const r = Math.min(w, h) / 2;
      const height = Math.max(w, h) * shape.heightRatio;
      return Math.PI * r * r * height;
    }
    case 'slab': {
      const depth = Math.min(w, h) * shape.depthFraction;
      return w * h * depth;
    }
    case 'hemisphere': {
      const r = Math.min(w, h) / 2;
      return (2 / 3) * Math.PI * r * r * r * shape.fillFraction;
    }
    case 'frustum': {
      const r1 = Math.min(w, h) / 2;
      const r2 = r1 * shape.topRatio;
      return (1 / 3) * Math.PI * d * (r1 * r1 + r1 * r2 + r2 * r2);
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
  
  if (hasValidDepth) {
    const rawDepth = toRealDepthMm(depthInfo.mean_depth, calibration, safeCurrentImgWidth);
    realDepthMm = Math.min(rawDepth, MAX_DEPTH_MM);
  } else {
    realDepthMm = adjustedFocalLength / calibration.pixelsPerMmAtCalibration;
    if (!isFinite(realDepthMm) || realDepthMm <= 0) realDepthMm = 500;
  }

  if (!realDepthMm || !isFinite(realDepthMm)) {
    throw new Error("Invalid depth value");
  }

  if (!adjustedFocalLength || !isFinite(adjustedFocalLength)) {
    throw new Error("Invalid focal length");
  }

  // 2. Convert pixels to MM using the scaled focal length or reference object scale
  let widthMm, heightMm;
  if (overridePixelsPerMm && isFinite(overridePixelsPerMm) && overridePixelsPerMm > 0) {
    widthMm = bbox.w / overridePixelsPerMm;
    heightMm = bbox.h / overridePixelsPerMm;
  } else {
    widthMm = (bbox.w * realDepthMm) / adjustedFocalLength;
    heightMm = (bbox.h * realDepthMm) / adjustedFocalLength;
  }

  if (!isFinite(widthMm) || widthMm < 0) widthMm = bbox.w || 100;
  if (!isFinite(heightMm) || heightMm < 0) heightMm = bbox.h || 100;

  let depthRange = 0;
  if (depthInfo && isFinite(depthInfo.max_depth) && isFinite(depthInfo.min_depth)) {
    depthRange = depthInfo.max_depth - depthInfo.min_depth;
  }
  if (!isFinite(depthRange) || depthRange < 0) depthRange = 0;

  const shapeBasedThickness = Math.min(widthMm, heightMm) * getDefaultDepthFraction(shape);
  const depthBasedThickness = depthRange * realDepthMm * 0.3;

  let thicknessMm = 0;
  if (depthRange > 0 && isFinite(depthBasedThickness)) {
     thicknessMm = Math.max(depthBasedThickness, shapeBasedThickness);
  } else {
     thicknessMm = shapeBasedThickness;
  }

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