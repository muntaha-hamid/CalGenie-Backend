const foodShapes = require('../data/foodShapes.json');

/**
 * Converts relative MiDaS depth to real-world depth in mm
 * using the saved calibration data.
 */
function toRealDepthMm(relativeDepth, calibration) {
  const calibrationDepthMm =
    calibration.focalLengthPx / calibration.pixelsPerMmAtCalibration;
  const scaleFactor =
    calibrationDepthMm / calibration.relativeDepthAtCalibration;
  return relativeDepth * scaleFactor;
}

/**
 * Returns a default depth fraction for a given shape
 * when depth-map variation is insufficient.
 */
function getDefaultDepthFraction(shape) {
  const fractions = {
    ellipsoid: 0.5,
    cylinder: 0.6,
    slab: 0.2,
    hemisphere: 0.5,
    frustum: 0.4,
    curved_cylinder: 0.3,
  };
  return fractions[shape.shape] ?? 0.4;
}

/**
 * Computes volume in cm³ from real-world dimensions (cm)
 * using the shape model for the detected food class.
 */
function computeVolume(shape, wMm, hMm, dMm) {
  // Convert mm → cm
  const w = wMm / 10;
  const h = hMm / 10;
  const d = dMm / 10;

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
      // Approximate banana/curved items as a thinner ellipsoid
      const r = Math.min(w, h) / 2;
      const len = Math.max(w, h);
      return Math.PI * r * r * len * 0.6;
    }

    default:
      // Fallback: treat as half a bounding box
      return w * h * d * 0.5;
  }
}

/**
 * Computes IoU (Intersection over Union) between two bounding boxes.
 */
function computeIoU(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);

  if (x2 < x1 || y2 < y1) return 0;

  const intersection = (x2 - x1) * (y2 - y1);
  const aArea = a.w * a.h;
  const bArea = b.w * b.h;
  return intersection / (aArea + bArea - intersection);
}

/**
 * Reduces estimated volume for overlapping detections.
 * Mutates the detections array in place.
 */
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
 * Main function: given a YOLO bbox (pixels), depth info from Python service,
 * saved calibration, and detected food class — returns volume estimate in cm³
 * with uncertainty bounds.
 *
 * @param {Object} bbox          - { x, y, w, h } in pixels
 * @param {Object} depthInfo     - { mean_depth, std_depth, min_depth, max_depth } (relative 0–1)
 * @param {Object} calibration   - saved user calibration object
 * @param {string} foodClass     - YOLO class label e.g. "chicken_breast"
 * @returns {Object}             - { volumeCm3, minVolumeCm3, maxVolumeCm3, dimensionsMm }
 */
function estimateVolume(bbox, depthInfo, calibration, foodClass) {
  const shape = foodShapes[foodClass] ?? foodShapes['default'];

  // Convert relative depth → real-world mm
  const realDepthMm = toRealDepthMm(depthInfo.mean_depth, calibration);
  const pixelsPerMm = calibration.focalLengthPx / realDepthMm;

  // Convert bounding box from pixels → mm
  const widthMm = bbox.w / pixelsPerMm;
  const heightMm = bbox.h / pixelsPerMm;

  // Estimate the third dimension (thickness / depth of the food itself)
  const depthRange = depthInfo.max_depth - depthInfo.min_depth;
  const thicknessMm = Math.max(
    depthRange * realDepthMm * 0.5,                                  // from depth map variation
    Math.min(widthMm, heightMm) * getDefaultDepthFraction(shape)     // from shape model
  );

  const volumeCm3 = computeVolume(shape, widthMm, heightMm, thicknessMm);

  // ±20% uncertainty band
  const UNCERTAINTY = 0.20;

  return {
    volumeCm3,
    minVolumeCm3: volumeCm3 * (1 - UNCERTAINTY),
    maxVolumeCm3: volumeCm3 * (1 + UNCERTAINTY),
    dimensionsMm: {
      width: Math.round(widthMm),
      height: Math.round(heightMm),
      depth: Math.round(thicknessMm),
    },
  };
}
module.exports = { estimateVolume, applyOverlapCorrection };