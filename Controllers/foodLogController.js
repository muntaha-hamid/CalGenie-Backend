const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();

exports.scanFood = async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: "Image file is required" });
        }

        // Mock YOLOv5 logic
        const mockPredictions = [
            { prediction: "rice", calories: 350 },
            { prediction: "udon", calories: 520 },
            { prediction: "apple", calories: 95 },
            { prediction: "chicken breast", calories: 165 },
            { prediction: "pizza slice", calories: 285 }
        ];

        const randomMock = mockPredictions[Math.floor(Math.random() * mockPredictions.length)];

        const confidence = parseFloat((Math.random() * (0.99 - 0.70) + 0.70).toFixed(2));
        const sizeCm = parseFloat((Math.random() * (20 - 5) + 5).toFixed(1));

        const foodLog = await prisma.foodLog.create({
            data: {
                userId: req.userId,
                imageUrl: req.file.path, // stored by multer
                prediction: randomMock.prediction,
                confidence,
                calories: randomMock.calories,
                sizeCm
            }
        });

        res.status(201).json(foodLog);

    } catch (error) {
        console.error("Scan Food Error:", error);
        res.status(500).json({ error: "Server error during food scan" });
    }
};

exports.getTodayDashboard = async (req, res) => {
    try {
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const tomorrow = new Date(today);
        tomorrow.setDate(tomorrow.getDate() + 1);

        const logs = await prisma.foodLog.findMany({
            where: {
                userId: req.userId,
                createdAt: {
                    gte: today,
                    lt: tomorrow
                }
            },
            orderBy: { createdAt: 'asc' }
        });

        const user = await prisma.user.findUnique({
            where: { id: req.userId },
            select: { dailyCalorieGoal: true }
        });

        const dailyGoal = user?.dailyCalorieGoal || 2000; // Default if not set
        const totalConsumed = logs.reduce((sum, log) => sum + log.calories, 0);
        const remaining = dailyGoal - totalConsumed;

        const formattedLogs = logs.map(log => ({
            prediction: log.prediction,
            calories: log.calories,
            time: log.createdAt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
        }));

        res.json({
            dailyGoal,
            totalConsumed,
            remaining,
            logs: formattedLogs
        });
    } catch (error) {
        console.error("Get Today Dashboard Error:", error);
        res.status(500).json({ error: "Server error getting dashboard data" });
    }
};

exports.getHistory = async (req, res) => {
    try {
        const logs = await prisma.foodLog.findMany({
            where: { userId: req.userId },
            orderBy: { createdAt: 'desc' }
        });

        const groupedByDate = logs.reduce((acc, log) => {
            const dateStr = log.createdAt.toISOString().split('T')[0];
            if (!acc[dateStr]) {
                acc[dateStr] = {
                    date: dateStr,
                    totalCalories: 0,
                    logs: []
                };
            }

            acc[dateStr].totalCalories += log.calories;
            acc[dateStr].logs.push({
                id: log.id,
                prediction: log.prediction,
                calories: log.calories,
                time: log.createdAt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
            });

            return acc;
        }, {});

        // Convert object to array
        const historyArray = Object.values(groupedByDate);

        res.json(historyArray);
    } catch (error) {
        console.error("Get History Error:", error);
        res.status(500).json({ error: "Server error getting history" });
    }
};
