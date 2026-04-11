const express = require("express");
const router = express.Router();
const foodLogsCRUDController = require("../Controllers/foodLogsCRUDController");
const authMiddleware = require("../middleware/authMiddleware");

// Apply auth middleware to all food log routes
router.use(authMiddleware);

router.post("/", foodLogsCRUDController.createFoodLog);
router.get("/", foodLogsCRUDController.getFoodLogs);
router.put("/:id", foodLogsCRUDController.updateFoodLog);
router.delete("/:id", foodLogsCRUDController.deleteFoodLog);

module.exports = router;
