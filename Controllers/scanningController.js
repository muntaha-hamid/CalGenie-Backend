const axios = require('axios');
const FormData = require('form-data');

const handleScan = async (req, res) => {
    try {
        // 1. Check if image was uploaded via Multer
        if (!req.file) {
            return res.status(400).json({ success: false, message: "No image uploaded" });
        }

        // 2. Prepare to send image to Python Model Repo (Port 8000)
        const form = new FormData();
        form.append('file', req.file.buffer, {
            filename: req.file.originalname,
            contentType: req.file.mimetype,
        });

        // 3. Call Python YOLOv11m Service
        const modelResponse = await axios.post('http://localhost:8000/predict', form, {
            headers: { ...form.getHeaders() }
        });

        const detections = modelResponse.data.detections;

        // 4. Process Detections & Estimate Volume
        const processedResults = detections.map(item => {
            const [x1, y1, x2, y2] = item.bbox;
            const width = x2 - x1;
            const height = y2 - y1;

            // VOLUME MATH (Geometric Proxy)
            // For the Monday demo, we use a simple cylindrical/box proxy
            // Volume = Area * (Average Depth Factor)
            const area = width * height;
            const depthFactor = 0.5; // This is a placeholder for your depth calibration
            const volume = (area * depthFactor).toFixed(2);

            return {
                food_name: item.food_name,
                confidence: (item.confidence * 100).toFixed(2) + "%",
                estimated_volume_px: volume, // Pixels cubed for now
                bbox: item.bbox
            };
        });

        // 5. Save to Database (Placeholder for your DB logic)
        // const newLog = await db.Log.create({ 
        //    user_id: req.user.id, 
        //    food_items: JSON.stringify(processedResults) 
        // });

        res.status(200).json({
            success: true,
            results: processedResults,
            timestamp: new Date().toISOString()
        });

    } catch (error) {
        console.error("AI Bridge Error:", error.message);
        console.error("Full error:", error);
        if (error.response) {
            console.error("Response status:", error.response.status);
            console.error("Response data:", error.response.data);
        }
        res.status(500).json({ success: false, message: "AI Model Service is down.", error: error.message });
    }
};

module.exports = { handleScan };