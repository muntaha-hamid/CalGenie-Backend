const express = require('express');
const multer = require('multer');
const exifr = require('exifr');

const { detectReferenceObject, REFERENCE_SIZES_MM } = require('../Services/CalibrationService.js');
const { getDepthInRegion } = require('../Services/DepthService.js');
const { saveUserCalibration } = require('../Services/UserService.js');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });

/**
 * POST /calibrate
 *
 * Body (multipart/form-data):
 *   - image           : image file
 *   - userId          : string
 *   - referenceObject : "credit_card" | "a4_paper" | "coin_1pkr"
 *
 * Response:
 *   { success: true, calibration: { ... } }
 */
router.post('/', upload.single('image'), async (req, res) => {
  try {
    const { userId, referenceObject } = req.body;

    if (!userId || !referenceObject) {
      return res.status(400).json({ error: 'userId and referenceObject are required.' });
    }

    if (!REFERENCE_SIZES_MM[referenceObject]) {
      return res.status(400).json({
        error: `Unknown reference object "${referenceObject}". ` +
          `Supported: ${Object.keys(REFERENCE_SIZES_MM).join(', ')}`,
      });
    }

    const imageBuffer = req.file.buffer;

    // ── 1. Read EXIF metadata ──────────────────────────────────────────────
    const exif = await exifr.parse(imageBuffer, {
      pick: [
        'FocalLength',
        'FocalLengthIn35mmFormat',
        'Make',
        'Model',
        'ImageWidth',
        'ImageHeight',
      ],
    }).catch(() => ({})); // EXIF missing is non-fatal

    // ── 2. Detect reference object ─────────────────────────────────────────
    const refBbox = await detectReferenceObject(imageBuffer, referenceObject);

    if (!refBbox) {
      return res.status(422).json({
        error: 'Could not detect the reference object. ' +
          'Try better lighting and make sure the object is fully visible.',
      });
    }

    // ── 3. Compute pixel-per-mm ratio ──────────────────────────────────────
    const refSizeMm = REFERENCE_SIZES_MM[referenceObject];
    const pixelsPerMm = refBbox.w / refSizeMm.w;

    // ── 4. Compute focal length in pixels ──────────────────────────────────
    // let focalLengthPx;

    // if (exif?.FocalLengthIn35mmFormat && exif?.ImageWidth) {
    //   // More accurate: derive from normalised 35mm focal length
    //   focalLengthPx = (exif.FocalLengthIn35mmFormat / 35) * exif.ImageWidth;
    // } else {
    //   // Fallback: assume standard 4.8 mm sensor width
    //   const SENSOR_WIDTH_MM = 2000;
    //   focalLengthPx = pixelsPerMm * SENSOR_WIDTH_MM;
    // }
    let focalLengthPx;
    
    // Get the image width even if EXIF is missing
    const imgWidth = exif?.ImageWidth || 3000; // Default to 3000 if totally unknown

    if (exif?.FocalLengthIn35mmFormat && exif?.ImageWidth) {
      focalLengthPx = (exif.FocalLengthIn35mmFormat / 35) * exif.ImageWidth;
    } else {
      // Standard Heuristic: Focal Length is usually ~85% of image width
      focalLengthPx = imgWidth * 0.85; 
    }

    // ── 5. Record relative depth of reference object ───────────────────────
    const depthInfo = await getDepthInRegion(imageBuffer, refBbox);

    const relativeDepth = depthInfo.mean_raw !== undefined ? depthInfo.mean_raw : depthInfo.mean_depth;

    // ── 6. Build and persist calibration ──────────────────────────────────
    const calibration = {
      focalLengthPx,
      pixelsPerMmAtCalibration: pixelsPerMm,
      relativeDepthAtCalibration: relativeDepth,
      sensorWidthMm: 4.8,
      deviceModel: `${exif?.Make ?? 'Unknown'} ${exif?.Model ?? 'Unknown'}`.trim(),
      referenceObject,
      imageWidth: imgWidth,
      calibratedAt: new Date().toISOString(),
    };

    await saveUserCalibration(userId, calibration);

    return res.json({ success: true, calibration });

  } catch (err) {
    console.error('[POST /calibrate]', err);
    return res.status(500).json({ error: 'Calibration failed.', details: err.message });
  }
});

module.exports = router;