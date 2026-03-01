const calculateBmi = (weightKg, heightCm) => {
    if (!weightKg || !heightCm) return null;
    const heightM = heightCm / 100;
    const bmi = weightKg / (heightM * heightM);
    return parseFloat(bmi.toFixed(2));
};

const getBmiCategory = (bmi) => {
    if (!bmi) return null;

    // Suggested status: Lose, Gain, Maintain -> Enum: UNDERWEIGHT, NORMAL, OVERWEIGHT
    if (bmi < 18.5) {
        return 'UNDERWEIGHT';
    } else if (bmi >= 18.5 && bmi <= 24.9) {
        return 'NORMAL';
    } else {
        return 'OVERWEIGHT';
    }
};

module.exports = {
    calculateBmi,
    getBmiCategory
};
