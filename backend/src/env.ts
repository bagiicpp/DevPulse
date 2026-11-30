import dotenv from "dotenv"

if (dotenv.config({ quiet: true }).error) {
  console.log("No .env file found, using system environment variables")
}
