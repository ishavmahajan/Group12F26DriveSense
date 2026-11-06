import process from "node:process";
import { supabaseAdmin } from "./supabase-admin";

async function testDriver() {
  const driverId = process.env.DEV_TEST_DRIVER_ID;

  if (!driverId) {
    throw new Error("Missing DEV_TEST_DRIVER_ID in backend/.env");
  }

  const { data, error } = await supabaseAdmin
    .from("drivers")
    .select("driver_id, name")
    .eq("driver_id", driverId)
    .single();

  if (error) {
    throw new Error(error.message);
  }

  console.log("Database connection successful.");
  console.log("Test driver:", data.name);
}

testDriver().catch((error: Error) => {
  console.error("Test failed:", error.message);
  process.exitCode = 1;
});