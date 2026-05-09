const { PrismaClient } = require("@prisma/client");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const prisma = new PrismaClient();

exports.register = async (req, res) => {
  try {
    const { name, email, password, weight, height, age, gender } = req.body;
    
    // Check if user already exists
    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      return res.status(400).json({ error: "User with this email already exists" });
    }
    
    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);
    
    // Simple BMI Calculation: weight (kg) / [height (m)]^2
    const heightInMeters = height / 100;
    const bmi = weight / (heightInMeters * heightInMeters);

    const calculateBmiCategory = (bmi) => {
      if (bmi < 18.5) return "UNDERWEIGHT";
      if (bmi < 25) return "NORMAL";
      return "OVERWEIGHT";
    };

    // Inside your register function in authController.js
    const user = await prisma.user.create({
    data: {
    name,
    email,
    passwordHash: hashedPassword,
    weight,
    height,
    age,
    gender: gender.toUpperCase(),
    bmi: parseFloat(bmi.toFixed(2)),
    bmiCategory: calculateBmiCategory(bmi)
  }
});
    
    res.status(201).json({ message: "User created", userId: user.id });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
};

exports.login = async (req, res) => {
  try {
    const { email, password } = req.body;

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      return res.status(401).json({ error: "Invalid email or password" });
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      return res.status(401).json({ error: "Invalid email or password" });
    }

    const token = jwt.sign(
      { userId: user.id },
      process.env.JWT_SECRET || 'fallback_secret_key',
      { expiresIn: "7d" }
    );

    res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        bmi: user.bmi,
        bmiCategory: user.bmiCategory
      }
    });

  } catch (error) {
    console.error("Login Error:", error);
    res.status(500).json({ error: "Server error during login" });
  }
};