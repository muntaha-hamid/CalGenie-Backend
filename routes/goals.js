const express = require("express");
const router = express.Router();
const goalsController = require("../Controllers/goalsController");
const authMiddleware = require("../middleware/authMiddleware");

// Apply auth middleware to all goals routes
router.use(authMiddleware);

router.get("/", goalsController.getGoal);
router.post("/", goalsController.setGoal);
router.put("/", goalsController.setGoal);

module.exports = router;
