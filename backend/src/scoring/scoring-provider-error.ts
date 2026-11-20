export type ScoringProviderErrorCode =
  | "timeout"
  | "rate_limited"
  | "service_unavailable"
  | "invalid_input"
  | "invalid_response";

export class ScoringProviderError extends Error {
  constructor(
    public readonly code: ScoringProviderErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ScoringProviderError";
  }

  get retryable(): boolean {
    return (
      this.code === "timeout" ||
      this.code === "rate_limited" ||
      this.code === "service_unavailable"
    );
  }
}