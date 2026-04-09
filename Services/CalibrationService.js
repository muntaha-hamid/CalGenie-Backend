const FormData = require('form-data');


const DEPTH_SERVICE_URL = process.env.DEPTH_SERVICE_URL ?? 'http://localhost:8001';

/**
 * Known real-world dimensions of supported reference objects.
 */
const REFERENCE_SIZES_MM = {
  credit_card: { w: 85.6, h: 54 },
  a4_paper: { w: 297, h: 210 },
  coin_1pkr: { w: 20, h: 20 },
};

/**
 * Calls the Python service to locate the reference object in the image
 * and returns its bounding box in pixels.
 *
 * @param {Buffer} imageBuffer
 * @param {string} referenceType  - one of the keys in REFERENCE_SIZES_MM
 * @returns {Promise<Object|null>} - { x, y, w, h } or null if not found
 */
async function detectReferenceObject(imageBuffer, referenceType) {
  const form = new FormData();
  form.append('image', imageBuffer, {
    filename: 'image.jpg',
    contentType: 'image/jpeg',
  });

  const url = `${DEPTH_SERVICE_URL}/detect-reference?reference_type=${referenceType}`;
  const res = await fetch(url, { method: 'POST', body: form });

  if (!res.ok) {
    throw new Error(`Calibration service error: ${res.status} ${res.statusText}`);
  }

  const data = await res.json();
  return data.detected ? data.bbox : null;
}
module.exports = { detectReferenceObject, REFERENCE_SIZES_MM };