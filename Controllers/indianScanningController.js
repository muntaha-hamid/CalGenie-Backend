// indianScanningController.js
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const { analyzeIndianFood } = require('../Services/IndianFoodService');
const exifr = require('exifr');
const fs    = require('fs');

async function scanIndianFood(req, res) {
  let imagePath = null;

  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No image uploaded' });
    }

    imagePath = req.file.path;
    const { userId } = req.body;

    if (!userId) {
      return res.status(400).json({ error: 'userId is required' });
    }

    // Step 1 — fetch user from PostgreSQL
    const user = await prisma.user.findUnique({
      where: { id: parseInt(userId) },
    });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

   

    // Step 2 — Fetch user's calibration from database, or fallback to default
    let calibration = await prisma.calibration.findUnique({
      where: { userId: parseInt(userId) }
    });

    if (!calibration) {
      console.log(`[Indian Scan] User ${userId} has no calibration. Using default.`);
      calibration = {
        focalLengthPx:              1000,
        imageWidth:                 640,
        pixelsPerMmAtCalibration:   5,
        relativeDepthAtCalibration: 0.5,
      };
    }


// Step 4 — run Indian food analysis
const result = await analyzeIndianFood(imagePath, calibration);

if (result.detections.length === 0) {
  return res.status(200).json({
    message: 'No Indian food detected in image',
    totalCalories: 0,
    detections: []
  });
}

    // Step 5 — save to food log
   await prisma.foodLog.create({
  data: {
    userId:     parseInt(userId),
    prediction: result.detections[0]?.foodName ?? 'unknown',
    confidence: result.detections[0]?.confidence ?? 0,
    calories:   result.totalCalories,
    sizeCm:     result.detections[0]?.dimensionsMm?.width ? result.detections[0].dimensionsMm.width / 10 : 10,
    density:    null,
    createdAt:  new Date()
  }
});

    // Step 6 — return results
    return res.status(200).json({
      success:       true,
      totalCalories: result.totalCalories,
      detections:    result.detections,
      cuisine:       'indian'
    });

  } catch (error) {
    console.error('Indian food scan error:', error);
    return res.status(500).json({ error: 'Scan failed', details: error.message });

  } finally {
    if (imagePath && fs.existsSync(imagePath)) {
      fs.unlinkSync(imagePath);
    }
  }
}

module.exports = { scanIndianFood };