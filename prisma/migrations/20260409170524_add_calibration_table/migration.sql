-- CreateTable
CREATE TABLE "Calibration" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "focalLengthPx" DOUBLE PRECISION NOT NULL,
    "pixelsPerMmAtCalibration" DOUBLE PRECISION NOT NULL,
    "relativeDepthAtCalibration" DOUBLE PRECISION NOT NULL,
    "sensorWidthMm" DOUBLE PRECISION NOT NULL DEFAULT 4.8,
    "deviceModel" TEXT NOT NULL DEFAULT 'Unknown',
    "referenceObject" TEXT NOT NULL,
    "calibratedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Calibration_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Calibration_userId_key" ON "Calibration"("userId");

-- AddForeignKey
ALTER TABLE "Calibration" ADD CONSTRAINT "Calibration_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
