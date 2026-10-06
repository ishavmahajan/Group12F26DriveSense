import process from "node:process";
import "dotenv/config";

async function testConnection() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;

  if (!url || !key) {
    throw new Error("Missing Supabase settings in backend/.env");
  }

  const response = await fetch(
    `${url.replace(/\/$/, "")}/auth/v1/settings`,
    {
      headers: {
        apikey: key,
      },
    }
  );

  if (!response.ok) {
    throw new Error(`Supabase returned status ${response.status}`);
  }

  console.log("Successfully connected to Supabase!");
}

testConnection().catch((error) => {
  console.error("Connection failed:", error.message);
  process.exitCode = 1;
});