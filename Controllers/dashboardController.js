const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();

exports.getDashboard = async (req, res) => {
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
            orderBy: { createdAt: 'desc' }
        });

        const user = await prisma.user.findUnique({
            where: { id: req.userId },
            select: { dailyCalorieGoal: true }
        });

        const dailyGoal = user?.dailyCalorieGoal || 2000;
        const totalConsumed = logs.reduce((sum, log) => sum + log.calories, 0);
        let remaining = dailyGoal - totalConsumed;
        if (remaining < 0) remaining = 0;

        const progressPercentage = dailyGoal > 0 ? Math.min(100, Math.round((totalConsumed / dailyGoal) * 100)) : 0;
        
        let alertMessage = null;
        if (totalConsumed > dailyGoal) {
            alertMessage = `You have exceeded your daily calorie goal by ${Math.round(totalConsumed - dailyGoal)} kcal.`;
        }

        // Top 10 foods
        const topFoodsAggregation = await prisma.foodLog.groupBy({
            by: ['prediction'],
            where: { userId: req.userId },
            _count: { prediction: true },
            orderBy: {
                _count: { prediction: 'desc' }
            },
            take: 10
        });
        
        const top10Foods = topFoodsAggregation.map(item => ({
            foodName: item.prediction,
            count: item._count.prediction
        }));

        const recentLogs = logs.slice(0, 5).map(log => ({
            id: log.id,
            foodName: log.prediction,
            calories: log.calories,
            time: log.createdAt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
        }));

        res.json({
            totalConsumed,
            dailyGoal,
            remaining,
            progressPercentage,
            alertMessage,
            top10Foods,
            recentLogs
        });
    } catch (error) {
        console.error("Dashboard Error:", error);
        res.status(500).json({ error: "Server error generating dashboard" });
    }
};
