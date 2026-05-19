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
const { calculateCalories, getWeightClamps } = require('../utils/calorieCalculator');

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

  // Step 2 — resolution compensation (fixing the imageWidth property name)
  const calibWidth = calibration.imageWidth || 640;
  const adjustedCalibration = {
    ...calibration,
    focalLengthPx: calibration.focalLengthPx * (imageWidth / calibWidth)
  };

  // Step 3 — estimate volume for each detection
  let detections = await Promise.all(rawDetections.map(async (det) => {
    const density = indianFoodDensity[det.foodName] ?? indianFoodDensity['default'];

    const { volumeCm3, minVolumeCm3, maxVolumeCm3, dimensionsMm } = estimateVolume(
      det.bbox,
      det.depthInfo,
      adjustedCalibration,
      det.foodName,
      imageWidth
    );

    // Call unified calorie calculator with weight clamps
    const calorieResult = await calculateCalories({ volumeCm3 }, det.foodName);
    const weightGrams = calorieResult.weightG;
    const calories = calorieResult.calories;

    // Uncertainty min/max calories calculation with clamps
    const calPer100g = indianFoodCalories[det.foodName] ?? 200;
    const clamps = getWeightClamps(det.foodName);
    const minWeight = Math.min(clamps.max, Math.max(clamps.min, minVolumeCm3 * density));
    const maxWeight = Math.min(clamps.max, Math.max(clamps.min, maxVolumeCm3 * density));
    const minCalories = Math.round((minWeight / 100) * calPer100g);
    const maxCalories = Math.round((maxWeight / 100) * calPer100g);

    return {
      foodName:     det.foodName,
      confidence:   det.confidence,
      weightGrams,
      volumeCm3:    Math.round(volumeCm3 * 10) / 10,
      calories,
      dimensionsMm,
      uncertainty: {
        minCalories,
        maxCalories
      },
      bbox: det.bbox,
      cuisine: 'indian'
    };
  }));

  // Step 4 — apply overlap correction
  detections = applyOverlapCorrection(detections);

  // Step 5 — total calories
  const totalCalories = Math.round(
    detections.reduce((sum, d) => sum + d.calories, 0)
  );

  return { totalCalories, detections };
}

module.exports = { analyzeIndianFood };