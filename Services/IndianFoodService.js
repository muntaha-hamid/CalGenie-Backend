// IndianFoodService.js
const axios = require('axios');
const FormData = require('form-data');
const fs = require('fs');
const { estimateVolume, applyOverlapCorrection } = require('../utils/volumeCalculator');

// Load your specific Indian food data
const indianFoodCalories = require('../data/indianFoodCalories.json');
const indianFoodDensity  = require('../data/indianFoodDensity.json');
const indianFoodShapes   = require('../data/indianFoodShapes.json');

const PYTHON_SERVICE_URL = process.env.INDIAN_PYTHON_SERVICE_URL || 'http://localhost:5001';

async function getIndianFoodDetections(imagePath, calibration ) {
  const form = new FormData();
  form.append('image', fs.createReadStream(imagePath));
  form.append('calibration', JSON.stringify(calibration));

  const response = await axios.post(
    `${PYTHON_SERVICE_URL}/detect-indian-food`,
    form,
    { headers: form.getHeaders() }
  );

  return response.data;
}

async function analyzeIndianFood(imagePath, calibration) {
  // Step 1 — get detections from Python
  const data = await getIndianFoodDetections(imagePath, calibration);
  const rawDetections = data.detections;
  const imageWidth = data.imageWidth;

  if (!rawDetections || rawDetections.length === 0) {
    return { totalCalories: 0, detections: [] };
  }

  // Step 2 — resolution compensation
  const adjustedCalibration = {
    ...calibration,
    focalLengthPx: calibration.focalLengthPx * 
                   (imageWidth / calibration.calibrationImageWidth)
  };


// Add this line right before Step 3
console.log("RAW DETECTIONS FROM PYTHON:", JSON.stringify(rawDetections, null, 2));



  // Step 3 — Use the pre-calculated results from Python
  let detections = rawDetections.map(det => {
    return {
      foodName: det.foodName,
      confidence: det.confidence,
      weightGrams: Math.round((det.volume_cm3 || 0) * (indianFoodDensity[det.foodName] ?? 1.0)),
      volumeCm3: Math.round((det.volume_cm3 || 0) * 10) / 10,
      calories: Math.round((det.calories || 0) * 10) / 10,
      dimensionsMm: det.dimensionsMm || { width: 0, height: 0, depth: 0 },
      uncertainty: {
        minCalories: Math.round((det.calories || 0) * 0.8),
        maxCalories: Math.round((det.calories || 0) * 1.2)
      },
      bbox: det.bbox || { x: 0, y: 0, w: 0, h: 0 },
      cuisine: 'indian'
    };
  });

  
  // Step 5 — total calories
  const totalCalories = Math.round(
    detections.reduce((sum, d) => sum + d.calories, 0) * 10
  ) / 10;

  return { totalCalories, detections };
}

module.exports = { analyzeIndianFood };
