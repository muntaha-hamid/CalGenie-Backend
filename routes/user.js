const express = require("express");
const router = express.Router();
const userController = require("../Controllers/userController");
const authMiddleware = require("../middleware/authMiddleware");

// Protection middleware for all user routes
router.use(authMiddleware);

router.get("/me", userController.getProfile);
router.put("/me", userController.updateProfile);
router.put("/goal", userController.updateGoal);

module.exports = router;
