const express = require('express');
const multer = require('multer');

const { estimateVolume, applyOverlapCorrection } = require('../utils/volumeCalculator.js');
const { calculateCalories } = require('../utils/calorieCalculator.js');
const { getDepthInRegion } = require('../Services/DepthService.js');
const { getUserCalibration } = require('../Services/UserService.js');

/**
 * Replace this import with your actual YOLO integration.
 * Expected return shape:
 *   [{ class: string, confidence: number, bbox: { x, y, w, h } }]
 */
const { runYOLO } = require('../Services/yoloService.js');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });

/**
 * POST /analyze
 *
 * Body (multipart/form-data):
 *   - image   : image file
 *   - userId  : string
 *
 * Response:
 * {
 *   detections: [
 *     {
 *       foodClass, weightG, calories, minCalories, maxCalories,
 *       confidenceRange, kcalPer100g, densityGPerCm3, volumeCm3,
 *       detectionConfidence, bbox
 *     }
 *   ],
 *   total: { calories, range }
 * }
 */
router.post('/analyze', upload.single('image'), async (req, res) => {
  try {
    const { userId } = req.body;

    if (!userId) {
      return res.status(400).json({ error: 'userId is required.' });
    }

    // ── 1. Load user calibration ───────────────────────────────────────────
    const calibration = await getUserCalibration(userId);

    if (!calibration) {
      return res.status(400).json({
        error: 'Camera not calibrated. Please complete the setup step first.',
      });
    }

    const imageBuffer = req.file.buffer;

    let currentImgWidth;
    try {
      const sizeOf = require('image-size').imageSize || require('image-size');
      const dimensions = sizeOf(imageBuffer);
      if (!dimensions || !dimensions.width) {
        throw new Error("Invalid image dimensions");
      }
      currentImgWidth = dimensions.width;
    } catch (err) {
      console.warn("Could not determine image width in analyze route:", err.message);
    }

    // ── 2. Run YOLO detection ──────────────────────────────────────────────
    const detections = await runYOLO(imageBuffer);
    // detections: [{ class, confidence, bbox: { x, y, w, h } }]

    if (!detections.length) {
      return res.json({
        detections: [],
        total: { calories: 0, range: '0–0 kcal' },
      });
    }

    // Reference Object Scaling
    const referenceSizes = {
      credit_card: 85.6,
      spoon: 40,
      fork: 25,
      default: 50
    };

    const referenceDetection = detections.find(d => Object.keys(referenceSizes).includes(d.class));
    let overridePixelsPerMm = null;

    if (referenceDetection) {
      const { w } = referenceDetection.bbox;
      const realWidthMm = referenceSizes[referenceDetection.class] || referenceSizes.default;
      overridePixelsPerMm = w / realWidthMm;

      console.log("[Reference Scaling]", {
        refClass: referenceDetection.class,
        refWidthPx: w,
        realWidthMm,
        pixelsPerMm: overridePixelsPerMm
      });
    }

    const foodDetections = detections.filter(d => !Object.keys(referenceSizes).includes(d.class));

    if (!foodDetections.length) {
      return res.json({
        detections: [],
        total: { calories: 0, range: '0–0 kcal' },
      });
    }

    // ── 3. Depth + volume + calories (parallel per detection) ──────────────
    const rawResults = await Promise.all(
      foodDetections.map(async (detection) => {
        const { class: foodClass, confidence, bbox } = detection;

        // Get depth statistics within this bounding box
        const depthInfo = await getDepthInRegion(imageBuffer, bbox);

        // Estimate 3D volume from bbox + depth + calibration + shape model
        const volumeResult = estimateVolume(bbox, depthInfo, calibration, foodClass, currentImgWidth, overridePixelsPerMm);

        // Convert volume → weight → calories
        const calorieResult = await calculateCalories(volumeResult, foodClass, confidence);

        return {
          ...calorieResult,
          detectionConfidence: confidence,
          bbox,
        };
      })
    );

    // ── 4. Apply overlap correction for adjacent / stacked items ──────────
    const results = applyOverlapCorrection(rawResults);

    // ── 5. Aggregate totals ────────────────────────────────────────────────
    const totalCalories = results.reduce((sum, r) => sum + r.calories, 0);
    const totalMin = results.reduce((sum, r) => sum + r.minCalories, 0);
    const totalMax = results.reduce((sum, r) => sum + r.maxCalories, 0);

    return res.json({
      detections: results,
      total: {
        calories: Math.round(totalCalories),
        range: `${Math.round(totalMin)}–${Math.round(totalMax)} kcal`,
      },
    });

  } catch (err) {
    console.error('[POST /analyze]', err);
    return res.status(500).json({ error: 'Analysis failed.', details: err.message });
  }
});

module.exports = router;