/**
 * UserService.js
 * Handles reading and writing user calibration data using Prisma.
 */

const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

/**
 * Returns the saved calibration for a user, or null if not yet calibrated.
 * @param {number|string} userId
 * @returns {Promise<Object|null>}
 */
async function getUserCalibration(userId) {
  return await prisma.calibration.findUnique({
    where: { userId: parseInt(userId, 10) }
  });
}

/**
 * Saves (upserts) the calibration for a user.
 * @param {number|string} userId
 * @param {Object} calibration
 * @returns {Promise<Object>} saved document
 */
async function saveUserCalibration(userId, calibration) {
  const uid = parseInt(userId, 10);
  return await prisma.calibration.upsert({
    where: { userId: uid },
    update: { ...calibration, calibratedAt: new Date() },
    create: { ...calibration, userId: uid, calibratedAt: new Date() }
  });
}

/**
 * Returns true if the user's calibration is still valid.
 * @param {number|string} userId
 * @param {string} currentDeviceModel
 * @returns {Promise<{ valid: boolean, reason?: string }>}
 */
async function checkCalibrationValidity(userId, currentDeviceModel) {
  const MAX_AGE_DAYS = 90;
  const cal = await getUserCalibration(userId);

  if (!cal) {
    return { valid: false, reason: 'No calibration found' };
  }

  if (cal.deviceModel !== currentDeviceModel) {
    return { valid: false, reason: 'Device model changed' };
  }

  const ageMs = Date.now() - new Date(cal.calibratedAt).getTime();
  const ageDays = ageMs / (1000 * 60 * 60 * 24);
  if (ageDays > MAX_AGE_DAYS) {
    return { valid: false, reason: `Calibration is ${Math.round(ageDays)} days old` };
  }

  return { valid: true };
}

module.exports = { getUserCalibration, saveUserCalibration, checkCalibrationValidity };