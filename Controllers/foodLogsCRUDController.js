const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();

exports.createFoodLog = async (req, res) => {
    try {
        const { foodName, calories, weight, volume, mealType } = req.body;
        
        if (!foodName || calories === undefined) {
            return res.status(400).json({ error: "foodName and calories are required" });
        }

        const foodLog = await prisma.foodLog.create({
            data: {
                userId: req.userId,
                prediction: foodName,
                calories: parseFloat(calories),
                confidence: 1.0, // Manual entries or post-edit confirmed entries are fully confident
                sizeCm: 0, // Deprecated or NA for manual edits
                weight: weight !== undefined ? parseFloat(weight) : null,
                volume: volume !== undefined ? parseFloat(volume) : null,
                mealType: mealType || null
            }
        });

        res.status(201).json(foodLog);
    } catch (error) {
        console.error("Create Food Log Error:", error);
        res.status(500).json({ error: "Server error creating food log" });
    }
};

exports.getFoodLogs = async (req, res) => {
    try {
        const { filter } = req.query; // daily, monthly, yearly
        const now = new Date();
        let startDate;

        if (filter === 'daily') {
            startDate = new Date(now.setHours(0,0,0,0));
        } else if (filter === 'monthly') {
            startDate = new Date(now.getFullYear(), now.getMonth(), 1);
        } else if (filter === 'yearly') {
            startDate = new Date(now.getFullYear(), 0, 1);
        } else {
            // Default to all history if no valid filter provided
            startDate = new Date(0);
        }

        const logs = await prisma.foodLog.findMany({
            where: {
                userId: req.userId,
                createdAt: {
                    gte: startDate
                }
            },
            orderBy: { createdAt: 'desc' }
        });

        res.json(logs);
    } catch (error) {
        console.error("Get Food Logs Error:", error);
        res.status(500).json({ error: "Server error getting food logs" });
    }
};

exports.updateFoodLog = async (req, res) => {
    try {
        const { id } = req.params;
        const parsedId = parseInt(id, 10);
        const { foodName, calories, weight, volume, mealType } = req.body;

        if (isNaN(parsedId)) {
            return res.status(400).json({ error: "Invalid food log ID" });
        }

        // Verify ownership before updating
        const existingLog = await prisma.foodLog.findFirst({
            where: { id: parsedId, userId: req.userId }
        });

        if (!existingLog) {
            return res.status(404).json({ error: "Food log not found or unauthorized" });
        }

        const updateData = {};
        if (foodName) updateData.prediction = foodName;
        if (calories !== undefined) updateData.calories = parseFloat(calories);
        if (weight !== undefined) updateData.weight = weight !== null ? parseFloat(weight) : null;
        if (volume !== undefined) updateData.volume = volume !== null ? parseFloat(volume) : null;
        if (mealType !== undefined) updateData.mealType = mealType;

        const updatedLog = await prisma.foodLog.update({
            where: { id: existingLog.id },
            data: updateData
        });

        res.json(updatedLog);
    } catch (error) {
        console.error("Update Food Log Error:", error);
        res.status(500).json({ error: "Server error updating food log" });
    }
};

exports.deleteFoodLog = async (req, res) => {
    try {
        const { id } = req.params;
        const parsedId = parseInt(id, 10);

        if (isNaN(parsedId)) {
            return res.status(400).json({ error: "Invalid food log ID" });
        }

        const deleteResult = await prisma.foodLog.deleteMany({
            where: {
                id: parsedId,
                userId: req.userId
            }
        });

        if (deleteResult.count === 0) {
            return res.status(404).json({ error: "Food log not found or unauthorized" });
        }
        
        res.json({ message: "Food log deleted successfully" });
    } catch (error) {
        console.error("Delete Food Log Error:", error);
        res.status(500).json({ error: "Server error deleting food log" });
    }
};
