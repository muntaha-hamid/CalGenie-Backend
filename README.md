1. Prerequisites
Ensure you have the following installed on your machine:

Node.js (v18 or higher recommended)

PostgreSQL (Ensure the service is running)

npm (comes with Node.js)

2. Installation
Clone the repository:

Bash
git clone https://github.com/muntaha-hamid/CalGenie-Backend.git
cd CalGenie-Backend
Install dependencies:

Bash
npm install
3. Environment Setup
Create a .env file in the root directory.

4. Database Initialization (Prisma)
Sync your database with the provided schema and generate the Prisma Client:

Bash
# Generate the Prisma Client
npx prisma generate

# Run migrations to create tables in PostgreSQL
npx prisma migrate dev --name init_calgenie
5. Running the Server
To start the backend with automatic restarts during development:

Bash
npm run dev
The server will be running at http://localhost:5000.

📁 Project Structure
Plaintext
CALGENIE-BACKEND/
├── Controllers/         # Logic for Auth, Users, and FoodLogs
├── middleware/          # JWT Auth and Multer upload configurations
├── prisma/              # Database schema and migrations
├── routes/              # Express route definitions
├── uploads/             # Directory for stored food images
├── server.js            # Entry point of the application
└── package.json         # Scripts and dependencies
🧪 Testing the API
You can test the endpoints using Thunder Client (VS Code) or Postman.

Register: POST /api/auth/register

Login: POST /api/auth/login

Scan Food: POST /api/food/scan (Use multipart/form-data)

Today's Dashboard: GET /api/food/today