const express = require('express');
const router = express.Router();
const multer = require('multer');
const { handleScan } = require('../Controllers/scanningController');

// Using memoryStorage is best for the "Bridge" so we don't clog your disk with temp images
const upload = multer({ storage: multer.memoryStorage() });

// The Scanning Endpoint
router.post('/process-scan', upload.single('image'), handleScan);

module.exports = router;