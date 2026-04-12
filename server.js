const express = require("express");
const cors = require("cors");
require("dotenv").config();

const authRoutes = require("./routes/auth");
const userRoutes = require("./routes/user");
const foodRoutes = require("./routes/foodLogs");
const scanRoutes = require("./routes/scan");
const calibrateRoutes = require("./routes/calibrate");

const app = express();

app.use(cors());
app.use(express.json());
app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/food", foodRoutes);
app.use("/api/scan", scanRoutes);
app.use("/api/calibrate", calibrateRoutes);
// Indian food
const indianScanRoutes = require('./routes/indianScanRoutes');
app.use('/api/indian-scan', indianScanRoutes);
app.get("/", (req, res) => {
  res.send("API is running...");
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));



