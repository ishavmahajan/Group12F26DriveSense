export function scoringMode(env: NodeJS.ProcessEnv = process.env): "disabled" | "mock" | "rule_based" {
  const mode = env.SCORING_MODE ?? "disabled";
  if (mode !== "disabled" && mode !== "mock" && mode !== "rule_based") throw new Error("SCORING_MODE must be disabled, mock or rule_based.");
  if (mode === "mock" && env.NODE_ENV !== "development") throw new Error("Mock scoring is only available in development.");
  return mode;
}
