// const exifr = require('exifr');
// const { detectReferenceObject, REFERENCE_SIZES_MM } = require('../Services/CalibrationService.js');
// const { getDepthInRegion } = require('../Services/DepthService.js');
// const { saveUserCalibration } = require('../Services/UserService.js');

// /**
//  * Handles the camera calibration process.
//  */
// exports.calibrateCamera = async (req, res) => {
//     try {
//         const { userId, referenceObject } = req.body;

//         if (!userId || !referenceObject) {
//             return res.status(400).json({ error: 'userId and referenceObject (e.g., credit_card) are required.' });
//         }

//         if (!req.file) {
//             return res.status(400).json({ error: 'No image file provided.' });
//         }

//         const imageBuffer = req.file.buffer;

//         // 1. Detect Reference Object and get real image dimensions
//         // We use the service we just updated
//         const detectionResult = await detectReferenceObject(imageBuffer, referenceObject);

//         if (!detectionResult) {
//             return res.status(422).json({
//                 error: 'Could not detect the reference object. Ensure the card is flat and clearly visible.'
//             });
//         }

//         const { bbox, imageWidth, imageHeight } = detectionResult;

//         // 2. Extract EXIF (if available) for better precision
//         const exif = await exifr.parse(imageBuffer).catch(() => null);

//         // 3. Compute pixel-per-mm ratio (How many pixels = 1mm?)
//         const refSizeMm = REFERENCE_SIZES_MM[referenceObject];
//         const pixelsPerMm = bbox.w / refSizeMm.w;

//         // 4. Compute Focal Length (The "Smart Fallback" for live camera)
//         let focalLengthPx;
//         if (exif?.FocalLengthIn35mmFormat) {
//             focalLengthPx = (exif.FocalLengthIn35mmFormat / 35) * imageWidth;
//         } else {
//             // Live camera fallback: 0.85 * width is a stable constant for mobile sensors
//             focalLengthPx = imageWidth * 0.85;
//         }

//         // 5. Get Reference Depth (How far away was the card held?)
//         // This is crucial for scaling the food later
//         const depthInfo = await getDepthInRegion(imageBuffer, bbox);

//         // 6. Final Calibration Object
//         const calibrationData = {
//             focalLengthPx,
//             pixelsPerMmAtCalibration: pixelsPerMm,
//             relativeDepthAtCalibration: depthInfo.mean_depth,
//             deviceModel: `${exif?.Make ?? 'Mobile'} ${exif?.Model ?? 'Camera'}`.trim(),
//             referenceObject,
//             imageWidth,
//             imageHeight,
//             calibratedAt: new Date().toISOString(),
//         };

//         // 7. Save to PostgreSQL
//         await saveUserCalibration(userId, calibrationData);

//         return res.status(200).json({
//             success: true,
//             message: "Calibration successful!",
//             calibration: calibrationData
//         });

//     } catch (err) {
//         console.error('[CalibrationController Error]:', err);
//         return res.status(500).json({
//             error: 'Calibration failed.',
//             details: err.message
//         });
//     }
// };