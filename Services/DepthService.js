const FormData = require('form-data');
const axios = require('axios');


const DEPTH_SERVICE_URL = process.env.DEPTH_SERVICE_URL ?? 'http://localhost:8001';

/**
 * Returns depth statistics for the region inside a bounding box.
 *
 * @param {Buffer} imageBuffer  - Raw image bytes
 * @param {Object} bbox         - { x, y, w, h } in pixels
 * @returns {Promise<Object>}   - { mean_depth, std_depth, min_depth, max_depth }
 */
async function getDepthInRegion(imageBuffer, bbox) {
//   const { x, y, w, h } = bbox;
const params = new URLSearchParams({
    x: Math.round(bbox.x),
    y: Math.round(bbox.y),
    w: Math.round(bbox.w),
    h: Math.round(bbox.h)
});
const url = `${DEPTH_SERVICE_URL}/depth/bbox?${params.toString()}`;
  const form = new FormData();
  form.append('file', imageBuffer, {
    filename: 'image.jpg',
    contentType: 'image/jpeg',
  });

  try {
    const res = await axios.post(url, form, {
      headers: { ...form.getHeaders() }
    });
    return res.data;
  } catch (error) {
    if (error.response) {
      throw new Error(`Depth service error: ${error.response.status} ${error.response.statusText}`);
    }
    throw new Error(`Depth service error: ${error.message}`);
  }
}

/**
 * Returns the full depth map for an image (2D array of relative depths).
 * Use this for debugging / visualisation — prefer getDepthInRegion in production.
 *
 * @param {Buffer} imageBuffer
 * @returns {Promise<Object>}  - { depth_map, width, height, mean_depth, model }
 */
async function getFullDepthMap(imageBuffer) {
  const form = new FormData();
  form.append('file', imageBuffer, {
    filename: 'image.jpg',
    contentType: 'image/jpeg',
  });

  try {
    const res = await axios.post(`${DEPTH_SERVICE_URL}/depth`, form, {
      headers: { ...form.getHeaders() }
    });
    return res.data;
  } catch (error) {
    if (error.response) {
      throw new Error(`Depth service error: ${error.response.status} ${error.response.statusText}`);
    }
    throw new Error(`Depth service error: ${error.message}`);
  }
}
module.exports = { getDepthInRegion, getFullDepthMap };