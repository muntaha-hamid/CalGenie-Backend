// testVolumeCalFixes.js
// Automated verification for CalGenie calorie estimation and volume fixes.

const { estimateVolume } = require('./utils/volumeCalculator');
const { calculateCalories, getWeightClamps } = require('./utils/calorieCalculator');

async function runTests() {
  console.log("=== STARTING CALORIE AND VOLUME ESTIMATION TESTS ===\n");

  let passed = true;

  // -------------------------------------------------------------
  // Test 1: Calorie Calculator Weight Clamps
  // -------------------------------------------------------------
  try {
    console.log("Test 1: Verification of Weight/Calorie Clamping...");
    
    // Toast (bread class) density ~ 0.35, kcal ~ 290
    // Large volume should get clamped to bread limit (max 120g)
    const toastVolume = { volumeCm3: 1000 }; 
    const toastResult = await calculateCalories(toastVolume, 'toast');
    console.log(`- Toast (1000 cm3): weight = ${toastResult.weightG}g (expected <= 120g), calories = ${toastResult.calories} kcal`);
    
    if (toastResult.weightG > 120 || toastResult.weightG < 15) {
      console.error("FAIL: Toast weight not clamped correctly!");
      passed = false;
    } else {
      console.log("PASS: Toast weight clamping verified.");
    }

    // Biryani (large main class) density ~ 0.8, kcal ~ 198
    // Large volume should get clamped to main meal limit (max 600g)
    const biryaniVolume = { volumeCm3: 5000 };
    const biryaniResult = await calculateCalories(biryaniVolume, 'biryani');
    console.log(`- Biryani (5000 cm3): weight = ${biryaniResult.weightG}g (expected <= 600g), calories = ${biryaniResult.calories} kcal`);

    if (biryaniResult.weightG > 600 || biryaniResult.weightG < 80) {
      console.error("FAIL: Biryani weight not clamped correctly!");
      passed = false;
    } else {
      console.log("PASS: Biryani weight clamping verified.");
    }
  } catch (err) {
    console.error("FAIL: Test 1 threw an error:", err);
    passed = false;
  }
  console.log("");

  // -------------------------------------------------------------
  // Test 2: Distance/Depth Scaling (Raw Disparity vs. Legacy)
  // -------------------------------------------------------------
  try {
    console.log("Test 2: Verification of Distance Scaling...");

    const bbox = { x: 100, y: 100, w: 200, h: 200 };
    const calibration = {
      focalLengthPx: 1000,
      pixelsPerMmAtCalibration: 5,
      relativeDepthAtCalibration: 1200, // raw disparity mean
      imageWidth: 640
    };

    // Case A: Food is closer to camera (disparity = 1800, which is larger than 1200)
    // Closer food -> pixels per mm should increase -> physical dimensions should be smaller -> volume smaller
    const depthInfoCloser = {
      mean_raw: 1800,
      min_raw: 1600,
      max_raw: 2000,
      mean_depth: 0.8,
      min_depth: 0.7,
      max_depth: 0.9
    };

    // Case B: Food is at calibration distance (disparity = 1200)
    const depthInfoCalibDist = {
      mean_raw: 1200,
      min_raw: 1000,
      max_raw: 1400,
      mean_depth: 0.5,
      min_depth: 0.4,
      max_depth: 0.6
    };

    const volCloser = estimateVolume(bbox, depthInfoCloser, calibration, 'rice', 640);
    const volCalib = estimateVolume(bbox, depthInfoCalibDist, calibration, 'rice', 640);

    console.log(`- Closer food volume: ${volCloser.volumeCm3.toFixed(2)} cm3`);
    console.log(`- Calibration distance food volume: ${volCalib.volumeCm3.toFixed(2)} cm3`);

    if (volCloser.volumeCm3 >= volCalib.volumeCm3) {
      console.error("FAIL: Closer food should have a smaller estimated volume!");
      passed = false;
    } else {
      console.log("PASS: Distance scaling verified. Closer objects are correctly downscaled.");
    }
  } catch (err) {
    console.error("FAIL: Test 2 threw an error:", err);
    passed = false;
  }
  console.log("");

  // -------------------------------------------------------------
  // Test 3: Legacy Calibration Fallback (Normalized Depth Maps)
  // -------------------------------------------------------------
  try {
    console.log("Test 3: Verification of Legacy Calibration Fallback...");

    const bbox = { x: 100, y: 100, w: 200, h: 200 };
    const legacyCalibration = {
      focalLengthPx: 1000,
      pixelsPerMmAtCalibration: 5,
      relativeDepthAtCalibration: 0.5, // legacy normalized value <= 1.0
      imageWidth: 640
    };

    const depthInfo = {
      mean_raw: 1200,
      min_raw: 1000,
      max_raw: 1400,
      mean_depth: 0.6,
      min_depth: 0.5,
      max_depth: 0.7
    };

    // This should not crash, and should scale using mean_depth/relativeDepth = 0.6/0.5 = 1.2
    const volLegacy = estimateVolume(bbox, depthInfo, legacyCalibration, 'rice', 640);
    console.log(`- Legacy calibration volume calculation succeeded: ${volLegacy.volumeCm3.toFixed(2)} cm3`);
    console.log("PASS: Legacy compatibility verified.");
  } catch (err) {
    console.error("FAIL: Test 3 threw an error:", err);
    passed = false;
  }
  console.log("");

  // -------------------------------------------------------------
  // Summary
  // -------------------------------------------------------------
  if (passed) {
    console.log("=== ALL TESTS PASSED SUCCESSFULLY! ===");
    process.exit(0);
  } else {
    console.log("=== SOME TESTS FAILED ===");
    process.exit(1);
  }
}

runTests();
