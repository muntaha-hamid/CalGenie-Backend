const express = require("express");
const router = express.Router();
const foodLogController = require("../Controllers/foodLogController");
const authMiddleware = require("../middleware/authMiddleware");
const uploadMiddleware = require("../middleware/uploadMiddleware");

// Apply auth middleware to all food routes
router.use(authMiddleware);

router.post("/scan", uploadMiddleware.single("image"), foodLogController.scanFood);
router.get("/today", foodLogController.getTodayDashboard);
router.get("/history", foodLogController.getHistory);

module.exports = router;
