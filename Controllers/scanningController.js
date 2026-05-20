const axios = require('axios');
const FormData = require('form-data');
const sizeOf = require('image-size').imageSize || require('image-size');
const { getDepthInRegion } = require('../Services/DepthService');
const { estimateVolume } = require('../utils/volumeCalculator');
const { calculateCalories } = require('../utils/calorieCalculator');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

const handleScan = async (req, res) => {
    try {
        const { userId } = req.body;
        if (!req.file || !userId) {
            return res.status(400).json({ success: false, message: "Image and userId are required" });
        }

        // 1. Fetch Saved Calibration
        const calibration = await prisma.calibration.findUnique({
            where: { userId: parseInt(userId) }
        });

        if (!calibration) {
            return res.status(404).json({ success: false, message: "Calibration required." });
        }

        // 2. Determine Current Image Dimensions (For resolution scaling)
        let currentImgWidth;
        try {
            const dimensions = sizeOf(req.file.buffer);
            if (!dimensions || !dimensions.width) {
                throw new Error("Invalid image dimensions");
            }
            // FIX: 'image-size' sometimes incorrectly returns the EXIF thumbnail size (e.g. 259px) 
            // instead of the actual 3000px+ image. If it returns something suspiciously small, 
            // default to the original calibration width to preserve scale math.
            if (calibration && calibration.imageWidth && dimensions.width < 500 && calibration.imageWidth > 1000) {
                currentImgWidth = calibration.imageWidth;
                console.log(`[Resolution Warning] Bypassed tiny parsed width ${dimensions.width}px. Using calibration width: ${currentImgWidth}px`);
            } else {
                currentImgWidth = dimensions.width;
            }
        } catch (err) {
            console.warn("image-size error:", err.message);
            currentImgWidth = calibration ? calibration.imageWidth : 3000;
        }

        // 3. Call YOLO Service
        const form = new FormData();
        form.append('file', req.file.buffer, {
            filename: req.file.originalname,
            contentType: req.file.mimetype,
        });

        const yoloServiceUrl = process.env.YOLO_SERVICE_URL || 'http://localhost:8002';
        const modelResponse = await axios.post(`${yoloServiceUrl}/predict`, form, {
            headers: { ...form.getHeaders() }
        });

        const detections = modelResponse.data.detections;
        // Detections are already filtered in the Python microservice using model-specific thresholds 
        // (0.50 for Indian model to prevent false positives, 0.25 for UEC-256 general model).
        const filteredDetections = detections;

        // Reference Object Scaling
        const referenceSizes = {
            credit_card: 85.6,
            spoon: 40,
            fork: 25,
            default: 50
        };

        const referenceDetection = filteredDetections.find(d => Object.keys(referenceSizes).includes(d.food_name));
        let overridePixelsPerMm = null;

        if (referenceDetection) {
            const [x1, y1, x2, y2] = referenceDetection.bbox;
            const refW = x2 - x1;
            const realWidthMm = referenceSizes[referenceDetection.food_name] || referenceSizes.default;
            overridePixelsPerMm = refW / realWidthMm;

            console.log("[Reference Scaling]", {
                refClass: referenceDetection.food_name,
                refWidthPx: refW,
                realWidthMm,
                pixelsPerMm: overridePixelsPerMm
            });
        }

        const foodDetections = filteredDetections.filter(d => !Object.keys(referenceSizes).includes(d.food_name));

        // 4. Process Detections
        const processedResults = await Promise.all(foodDetections.map(async (item) => {
            const { food_name, bbox, confidence } = item;
            const [x1, y1, x2, y2] = bbox;
            const bboxObj = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };

            // A. Get Depth Statistics
            const depthInfo = await getDepthInRegion(req.file.buffer, bboxObj);

            // B. Estimate Volume (Now passing currentImgWidth and overridePixelsPerMm)
            const volumeResult = estimateVolume(bboxObj, depthInfo, calibration, food_name, currentImgWidth, overridePixelsPerMm);

            // C. Convert to Calories
            const calorieResult = await calculateCalories(volumeResult, food_name);

            return {
                ...calorieResult,
                confidence: (confidence * 100).toFixed(2) + "%",
                bbox: bbox
            };
        }));

        const responsePayload = {
            success: true,
            results: processedResults,
            total_calories: processedResults.reduce((sum, r) => sum + r.calories, 0),
            deviceUsed: calibration.deviceModel,
            timestamp: new Date().toISOString()
        };
        console.log("[Backend Scan Response Sent to Frontend]:", JSON.stringify(responsePayload, null, 2));
        res.status(200).json(responsePayload);

    } catch (error) {
        console.error("AI Bridge Error:", error.message);
        res.status(500).json({ success: false, message: "AI Model Service is down." });
    }
};

module.exports = { handleScan };