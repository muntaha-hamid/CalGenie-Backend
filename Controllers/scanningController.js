const axios = require('axios');
const FormData = require('form-data');
const { getDepthInRegion } = require('../Services/DepthService');
const { estimateVolume } = require('../utils/volumeCalculator');
const { calculateCalories } = require('../utils/calorieCalculator');

const handleScan = async (req, res) => {
    try {
        // 1. Validate Image [cite: 475]
        if (!req.file) {
            return res.status(400).json({ success: false, message: "No image uploaded" });
        }
//?add this // Inside detections.map
// const processedResults = detections
//   .filter(item => item.confidence > 0.40) // 🛡️ Ignore anything below 40% confidence
//   .map(item => { ... });
        // 2. Setup Calibration (Mocked for Monday) [cite: 478]
        // This should eventually come from req.body.userId or DB
        // const calibration = {
        //     focalLengthPx: 1520,
        //     pixelsPerMmAtCalibration: 15.2,
        //     relativeDepthAtCalibration: 0.9
        // };
        const calibration = {
    // Focal length for a standard wide-angle phone lens (approx 26mm equiv)
    focalLengthPx: 2800, 
    
    // At a typical distance (~30cm), 1mm is usually around 3 to 5 pixels
    pixelsPerMmAtCalibration: 1.0, 
    
    // Most food photos are taken at a relative MiDaS depth of 0.6 to 0.8
    relativeDepthAtCalibration: 0.7 
};



        // 3. Call Python YOLOv11m Service (Port 8000) [cite: 483]
        const form = new FormData();
        form.append('file', req.file.buffer, {
            filename: req.file.originalname,
            contentType: req.file.mimetype,
        });

        const modelResponse = await axios.post('http://localhost:8000/predict', form, {
            headers: { ...form.getHeaders() }
        });

        const detections = modelResponse.data.detections;

        // 4. Process Detections with Depth, Volume, and Calories 
        const filteredDetections = detections.filter(item => item.confidence > 0.45);

        const processedResults = await Promise.all(filteredDetections.map(async (item) => {
            const { food_name, bbox, confidence } = item;
            const [x1, y1, x2, y2] = bbox;

            // Format bbox for the depth service [cite: 487]
            const bboxObj = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };

            // A. Get Depth Statistics from Port 8001 [cite: 489]
            const depthInfo = await getDepthInRegion(req.file.buffer, bboxObj);

            // B. Estimate 3D Volume (cm3) [cite: 491]
            const volumeResult = estimateVolume(bboxObj, depthInfo, calibration, food_name);

            // C. Convert to Calories and Weight [cite: 493]
            const calorieResult = await calculateCalories(volumeResult, food_name);

            return {
                ...calorieResult,
                confidence: (confidence * 100).toFixed(2) + "%",
                bbox: bbox
            };
        }));

        // 5. Final Combined Response [cite: 505]
        res.status(200).json({
            success: true,
            results: processedResults,
            total_calories: processedResults.reduce((sum, r) => sum + r.calories, 0),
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