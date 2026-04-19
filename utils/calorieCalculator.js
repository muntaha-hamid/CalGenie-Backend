// utils/calorieCalculator.js
// const foodDensity = require('../data/foodDensity.json');
const foodDensityRaw = require('../data/foodDensity.json');
const foodShapesRaw = require('../data/foodShapes.json');

const foodDensityByName = {};
for (const [key, value] of Object.entries(foodShapesRaw)) {
  if (value && value.name && foodDensityRaw[key] !== undefined) {
    foodDensityByName[value.name] = foodDensityRaw[key];
    foodDensityByName[value.name.replace(/ /g, '_')] = foodDensityRaw[key];
  }
}
async function calculateCalories(volumeResult, foodClass) {
    const { volumeCm3 } = volumeResult;
    // const density = foodDensity[foodClass] || foodDensity.default; // [cite: 361, 438]
      const density = foodDensityByName[foodClass] ?? foodDensityRaw.default ?? 0.75;

    // Calculate weight in grams [cite: 441, 442]
    const weightG = volumeCm3 * density;

    // Nutrition Lookup (Using your fallback values for now) [cite: 424, 425]
    const kcalPer100g = getFallbackCalories(foodClass);
    const calories = (weightG / 100) * kcalPer100g; // [cite: 446, 448]

    return {
        foodClass,
        weightG: Math.round(weightG),
        calories: Math.round(calories),
        volumeCm3
    };
}

function getFallbackCalories(foodClass) {
    const fallback = { "udon_noodle": 130, "rice": 130, "default": 150 }; // [cite: 427, 429]
    const normalized = foodClass.replace(/ /g, '_');
    return fallback[normalized] || fallback[foodClass] || fallback.default;
}
// Change "export async function calculateCalories" to "async function calculateCalories"
module.exports = { calculateCalories };