// IndianFoodService.js
// Handles Indian food detection by calling Python pipeline
// Mirrors DepthService.js pattern used by friend

const axios = require('axios');
const FormData = require('form-data');
const fs = require('fs');
const path = require('path');

const indianFoodCalories = require('../data/indianFoodCalories.json');
const indianFoodDensity  = require('../data/indianFoodDensity.json');
const indianFoodShapes   = require('../data/indianFoodShapes.json');
const { estimateVolume, applyOverlapCorrection } = require('../utils/volumeCalculator');

const PYTHON_SERVICE_URL = process.env.INDIAN_PYTHON_SERVICE_URL || 'http://localhost:5001';

/**
 * Calls Python service to get YOLO detections + MiDaS depth info
 * for Indian food items
 */
async function getIndianFoodDetections(imagePath, calibration) {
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

/**
 * Main function — detects Indian food and estimates calories
 * Called from indianScanningController.js
 *
 * @param {string} imagePath   - path to uploaded food image
 * @param {Object} calibration - user calibration from PostgreSQL
 * @returns {Object}           - detections with calories and total
 */
async function analyzeIndianFood(imagePath, calibration) {
  // Step 1 — get detections + depth from Python
  const { detections: rawDetections, imageWidth } = 
    await getIndianFoodDetections(imagePath, calibration);

  if (!rawDetections || rawDetections.length === 0) {
    return { totalCalories: 0, detections: [] };
  }

  // Step 2 — resolution compensation (same fix as friend's code)
  const adjustedCalibration = {
    ...calibration,
    focalLengthPx: calibration.focalLengthPx * 
                   (imageWidth / calibration.calibrationImageWidth)
  };

  // Step 3 — estimate volume for each detection
  let detections = rawDetections.map(det => {
    const shape = indianFoodShapes[det.foodName] ?? indianFoodShapes['default'];
    const density = indianFoodDensity[det.foodName] ?? indianFoodDensity['default'];

    const { volumeCm3, minVolumeCm3, maxVolumeCm3, dimensionsMm } = estimateVolume(
      det.bbox,
      det.depthInfo,
      adjustedCalibration,
      det.foodName,
      indianFoodShapes
    );

    // Weight from volume × density
    const weightGrams = Math.min(800, Math.max(20, volumeCm3 * density));

    // Calories
    const calPer100g = indianFoodCalories[det.foodName] ?? 200;
    const calories   = (weightGrams / 100) * calPer100g;

    return {
      foodName:     det.foodName,
      confidence:   det.confidence,
      weightGrams:  Math.round(weightGrams),
      volumeCm3:    Math.round(volumeCm3 * 10) / 10,
      calories:     Math.round(calories * 10) / 10,
      dimensionsMm,
      uncertainty: {
        minCalories: Math.round((minVolumeCm3 * density / 100) * calPer100g),
        maxCalories: Math.round((maxVolumeCm3 * density / 100) * calPer100g)
      },
      bbox: det.bbox,
      cuisine: 'indian'
    };
  });

  // Step 4 — apply overlap correction (same as friend's code)
  detections = applyOverlapCorrection(detections);

  // Step 5 — total calories
  const totalCalories = Math.round(
    detections.reduce((sum, d) => sum + d.calories, 0) * 10
  ) / 10;

  return { totalCalories, detections };
}

module.exports = { analyzeIndianFood };