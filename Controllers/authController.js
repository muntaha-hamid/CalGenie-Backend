const { PrismaClient } = require("@prisma/client");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const prisma = new PrismaClient();

exports.register = async (req, res) => {
  try {
    const { name, email, password, weight, height, age, gender } = req.body;
    
    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);
    
    // Simple BMI Calculation: weight (kg) / [height (m)]^2
    const heightInMeters = height / 100;
    const bmi = weight / (heightInMeters * heightInMeters);

    const user = await prisma.user.create({
      data: {
        name, email, password: hashedPassword,
        weight, height, age, gender, bmi: parseFloat(bmi.toFixed(2))
      }
    });

    res.status(201).json({ message: "User created", userId: user.id });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
};