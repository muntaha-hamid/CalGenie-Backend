// Indian food scanning routes
const express = require('express');
const router  = express.Router();
const multer  = require('multer');
const { scanIndianFood } = require('../Controllers/indianScanningController');
const protect = require('../middleware/authMiddleware');

const upload = multer({ dest: 'uploads/' });

// POST /api/indian-scan
router.post('/', protect, upload.single('image'), scanIndianFood);

module.exports = router;