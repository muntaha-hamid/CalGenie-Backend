const axios = require('axios');
const FormData = require('form-data');
const { getDepthInRegion } = require('../Services/DepthService');
const { estimateVolume } = require('../utils/volumeCalculator');
const { calculateCalories } = require('../utils/calorieCalculator');
const { PrismaClient } = require('@prisma/client'); // Import Prisma
const prisma = new PrismaClient();

const handleScan = async (req, res) => {
    try {
        // 1. Validate Input
        const { userId } = req.body; // Frontend must send this
        if (!req.file || !userId) {
            return res.status(400).json({ success: false, message: "Image and userId are required" });
        }

        // 2. Fetch REAL Calibration from Database 
        // No more mocks! We use the values you just saved today.
        const calibration = await prisma.calibration.findUnique({
            where: { userId: parseInt(userId) }
        });

        if (!calibration) {
            return res.status(404).json({ 
                success: false, 
                message: "No camera calibration found for this user. Please calibrate in profile settings." 
            });
        }

        // 3. Call Python YOLOv11m Service (Port 8000)
        const form = new FormData();
        form.append('file', req.file.buffer, {
            filename: req.file.originalname,
            contentType: req.file.mimetype,
        });

        const modelResponse = await axios.post('http://localhost:8000/predict', form, {
            headers: { ...form.getHeaders() }
        });

        const detections = modelResponse.data.detections;

        // 4. Process Detections 
        // Using confidence > 0.45 as you requested
        const filteredDetections = detections.filter(item => item.confidence > 0.45);

        const processedResults = await Promise.all(filteredDetections.map(async (item) => {
            const { food_name, bbox, confidence } = item;
            const [x1, y1, x2, y2] = bbox;

            const bboxObj = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };

            // A. Get Depth from MiDaS (Port 8001)
            const depthInfo = await getDepthInRegion(req.file.buffer, bboxObj);

            // B. Estimate 3D Volume using the SAVED calibration
            const volumeResult = estimateVolume(bboxObj, depthInfo, calibration, food_name);

            // C. Convert to Calories
            const calorieResult = await calculateCalories(volumeResult, food_name);

            return {
                ...calorieResult,
                confidence: (confidence * 100).toFixed(2) + "%",
                bbox: bbox
            };
        }));

        // 5. Final Response
        res.status(200).json({
            success: true,
            results: processedResults,
            total_calories: processedResults.reduce((sum, r) => sum + r.calories, 0),
            deviceUsed: calibration.deviceModel, // Nice to show which phone was used
            timestamp: new Date().toISOString()
        });

    } catch (error) {
        console.error("Analysis Error:", error.message);
        res.status(500).json({
            success: false,
            message: "Failed to process scan.",
            error: error.message
        });
    }
};

module.exports = { handleScan };