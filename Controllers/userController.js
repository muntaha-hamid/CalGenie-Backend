const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();
const { calculateBmi, getBmiCategory } = require("../utils/bmiCalculator");

exports.getProfile = async (req, res) => {
    try {
        const user = await prisma.user.findUnique({
            where: { id: req.userId },
            select: {
                id: true,
                name: true,
                email: true,
                weight: true,
                height: true,
                age: true,
                gender: true,
                bmi: true,
                bmiCategory: true,
                dailyCalorieGoal: true,
                createdAt: true,
                updatedAt: true
            }
        });

        if (!user) {
            return res.status(404).json({ error: "User not found" });
        }

        res.json(user);
    } catch (error) {
        console.error("Get Profile Error:", error);
        res.status(500).json({ error: "Server error getting profile" });
    }
};

exports.updateProfile = async (req, res) => {
    try {
        const { weight, height, age, gender } = req.body;
        let updateData = {};

        if (weight !== undefined) updateData.weight = weight;
        if (height !== undefined) updateData.height = height;
        if (age !== undefined) updateData.age = age;
        if (gender !== undefined) {
            updateData.gender = gender.toUpperCase(); // Ensure Enum matching
        }

        // Attempt to recalculate BMI if weight or height are provided
        // We need both current weight and height to calculate BMI accurately, 
        // so let's fetch current user first if we don't have both in the request
        const currentUser = await prisma.user.findUnique({
            where: { id: req.userId },
            select: { weight: true, height: true }
        });

        const newWeight = weight !== undefined ? weight : currentUser.weight;
        const newHeight = height !== undefined ? height : currentUser.height;

        if (newWeight && newHeight) {
            const newBmi = calculateBmi(newWeight, newHeight);
            updateData.bmi = newBmi;
            updateData.bmiCategory = getBmiCategory(newBmi);
        }

        const updatedUser = await prisma.user.update({
            where: { id: req.userId },
            data: updateData,
            select: {
                id: true,
                name: true,
                weight: true,
                height: true,
                age: true,
                gender: true,
                bmi: true,
                bmiCategory: true
            }
        });

        res.json(updatedUser);
    } catch (error) {
        console.error("Update Profile Error:", error);
        res.status(500).json({ error: "Server error updating profile" });
    }
};

exports.updateGoal = async (req, res) => {
    try {
        const { dailyCalorieGoal } = req.body;

        if (dailyCalorieGoal === undefined) {
            return res.status(400).json({ error: "dailyCalorieGoal is required" });
        }

        const updatedUser = await prisma.user.update({
            where: { id: req.userId },
            data: { dailyCalorieGoal },
            select: {
                id: true,
                name: true,
                dailyCalorieGoal: true
            }
        });

        res.json(updatedUser);
    } catch (error) {
        console.error("Update Goal Error:", error);
        res.status(500).json({ error: "Server error updating goal" });
    }
};
