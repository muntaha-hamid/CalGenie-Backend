const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();

exports.getGoal = async (req, res) => {
    try {
        const user = await prisma.user.findUnique({
            where: { id: req.userId },
            select: { dailyCalorieGoal: true }
        });

        if (!user) {
            return res.status(404).json({ error: "User not found" });
        }

        res.json({ dailyCalorieGoal: user.dailyCalorieGoal || 2000 }); // Provide default if not set
    } catch (error) {
        console.error("Get Goal Error:", error);
        res.status(500).json({ error: "Server error getting calorie goal" });
    }
};

exports.setGoal = async (req, res) => {
    try {
        const { dailyCalorieGoal } = req.body;

        if (!dailyCalorieGoal || Number.isNaN(Number(dailyCalorieGoal)) || Number(dailyCalorieGoal) <= 0) {
            return res.status(400).json({ error: "Valid dailyCalorieGoal is required" });
        }

        const user = await prisma.user.update({
            where: { id: req.userId },
            data: { dailyCalorieGoal: parseInt(dailyCalorieGoal, 10) },
            select: { id: true, dailyCalorieGoal: true }
        });

        res.json(user);
    } catch (error) {
        console.error("Set Goal Error:", error);
        res.status(500).json({ error: "Server error setting calorie goal" });
    }
};
