// utils/calorieCalculator.js  (fixed)
//
// Bugs fixed vs original:
//   1. indianFoodCalories.json was never loaded — getFallbackCalories only had 3 entries
//   2. indianFoodDensity.json was never loaded — all Indian food used default density 0.75
//   3. foodDensityByName lookup silently failed for Indian food names
//   4. foodClass arriving as a numeric string (UEC class ID) wasn't handled

const foodDensityRaw     = require('../data/foodDensity.json');
const foodShapesRaw      = require('../data/foodShapes.json');
const foodCaloriesRaw    = require('../data/foodCalories.json');
const indianCalories     = require('../data/indianFoodCalories.json');   // was missing
const indianDensity      = require('../data/indianFoodDensity.json');    // was missing

// ── Build name→density map for UEC foods (numeric-keyed foodShapes + foodDensity) ──
// foodShapes: { "1": { name: "rice", ... }, "2": { name: "eels on rice", ... } }
// foodDensity: { "1": 0.85, "2": 0.95, ... }
const uecDensityByName = {};
for (const [key, shapeEntry] of Object.entries(foodShapesRaw)) {
  if (shapeEntry && shapeEntry.name && foodDensityRaw[key] !== undefined) {
    const nameLower = shapeEntry.name.toLowerCase();
    uecDensityByName[nameLower]                       = foodDensityRaw[key];
    uecDensityByName[nameLower.replace(/ /g, '_')]    = foodDensityRaw[key];
  }
}

// ── Build name→kcal map for UEC foods (numeric-keyed foodShapes + foodCalories) ──
const uecCaloriesByName = {};
for (const [key, shapeEntry] of Object.entries(foodShapesRaw)) {
  if (shapeEntry && shapeEntry.name && foodCaloriesRaw[key] !== undefined) {
    const nameLower = shapeEntry.name.toLowerCase();
    uecCaloriesByName[nameLower]                       = foodCaloriesRaw[key];
    uecCaloriesByName[nameLower.replace(/ /g, '_')]    = foodCaloriesRaw[key];
  }
}

/**
 * Resolve kcal/100g for a food class name.
 * Priority: Indian calories JSON → UEC name map → numeric ID fallback → default 150
 */
function getKcalPer100g(foodClass) {
  const name       = String(foodClass).toLowerCase().trim();
  const nameUnderscore = name.replace(/ /g, '_');

  // 1. Indian food calories (indianFoodCalories.json is keyed by exact lowercase name)
  if (indianCalories[name] !== undefined)            return indianCalories[name];
  if (indianCalories[nameUnderscore] !== undefined)  return indianCalories[nameUnderscore];

  // 2. UEC name→kcal map built from foodShapes + foodCalories
  if (uecCaloriesByName[name] !== undefined)            return uecCaloriesByName[name];
  if (uecCaloriesByName[nameUnderscore] !== undefined)  return uecCaloriesByName[nameUnderscore];

  // 3. If foodClass is a numeric string (raw UEC class ID), look up directly
  if (!isNaN(foodClass) && foodCaloriesRaw[String(foodClass)] !== undefined) {
    return foodCaloriesRaw[String(foodClass)];
  }

  // 4. Default
  return foodCaloriesRaw.default ?? 150;
}

/**
 * Resolve density (g/cm³) for a food class name.
 * Priority: Indian density JSON → UEC name map → numeric ID fallback → default 0.75
 */
function getDensity(foodClass) {
  const name           = String(foodClass).toLowerCase().trim();
  const nameUnderscore = name.replace(/ /g, '_');

  // 1. Indian density JSON (keyed by lowercase name)
  if (indianDensity[name] !== undefined)            return indianDensity[name];
  if (indianDensity[nameUnderscore] !== undefined)  return indianDensity[nameUnderscore];

  // 2. UEC name→density map built from foodShapes + foodDensity
  if (uecDensityByName[name] !== undefined)            return uecDensityByName[name];
  if (uecDensityByName[nameUnderscore] !== undefined)  return uecDensityByName[nameUnderscore];

  // 3. If foodClass is a numeric string (raw UEC class ID), look up directly
  if (!isNaN(foodClass) && foodDensityRaw[String(foodClass)] !== undefined) {
    return foodDensityRaw[String(foodClass)];
  }

  // 4. Default
  return foodDensityRaw.default ?? 0.75;
}

/**
 * Helper to get min/max weight clamps (g) per food class for portion size sanity checks.
 */
function getWeightClamps(foodClass) {
  const name = String(foodClass).toLowerCase().trim();
  
  // Breads / Small snacks / Sides
  if (name.includes('toast') || name.includes('bread') || name.includes('croissant') || 
      name.includes('muffin') || name.includes('scone') || name.includes('cookie') || 
      name.includes('egg sunny-side') || name.includes('boiled egg') || name.includes('sushi') ||
      name.includes('natto') || name.includes('tofu') || name.includes('dumpling') || 
      name.includes('nugget') || name.includes('satay') || name.includes('tikki') || 
      name.includes('adhirasam') || name.includes('anarsa') || name.includes('appe') ||
      name.includes('gulab jamun') || name.includes('rasgulla') || name.includes('jalebi')) {
    return { min: 15, max: 120 };
  }
  
  // Medium sides / Salads / Small main items
  if (name.includes('salad') || name.includes('soup') || name.includes('potage') || 
      name.includes('sausage') || name.includes('omelet') || name.includes('croquette') || 
      name.includes('sashimi') || name.includes('tempura') || name.includes('yakitori') || 
      name.includes('chapati') || name.includes('roti') || name.includes('naan') ||
      name.includes('lassi')) {
    return { min: 30, max: 300 };
  }
  
  // Large main dishes (Rice, Noodles, Curry, Pizza, Burger, Biryani)
  return { min: 80, max: 600 };
}

/**
 * Main calorie calculation.
 *
 * @param {object} volumeResult  - { volumeCm3, ... } from volumeCalculator.js
 * @param {string} foodClass     - food name (e.g. "karela bharta") or UEC numeric ID string
 * @returns {object}             - { foodClass, weightG, calories, volumeCm3 }
 */
async function calculateCalories(volumeResult, foodClass) {
  const { volumeCm3 } = volumeResult;

  const density     = getDensity(foodClass);
  const kcalPer100g = getKcalPer100g(foodClass);

  let weightG  = volumeCm3 * density;
  
  // Apply portion-size weight clamps to prevent unrealistic volumes from causing extreme calorie results
  const clamps = getWeightClamps(foodClass);
  if (weightG < clamps.min) {
    console.log(`[Calorie Clamping] ${foodClass} weight ${weightG.toFixed(1)}g clamped to min ${clamps.min}g`);
    weightG = clamps.min;
  } else if (weightG > clamps.max) {
    console.log(`[Calorie Clamping] ${foodClass} weight ${weightG.toFixed(1)}g clamped to max ${clamps.max}g`);
    weightG = clamps.max;
  }

  const calories = (weightG / 100) * kcalPer100g;

  if (process.env.NODE_ENV !== 'production') {
    console.log('[Calorie Debug]', {
      foodClass,
      volumeCm3: volumeCm3.toFixed(2),
      density,
      kcalPer100g,
      weightG: weightG.toFixed(1),
      calories: calories.toFixed(1),
    });
  }

  return {
    foodClass,
    weightG:   Math.round(weightG),
    calories:  Math.round(calories),
    volumeCm3,
  };
}

module.exports = { calculateCalories, getKcalPer100g, getDensity, getWeightClamps };