import type { GpsReading, MotionReading } from "./trip";
import type { RuleBasedScore } from "./rule-based-score";
import type { UploadMetadata } from "./trip-upload";

export type ScoringInput = {
  trip_id: string;
  start_time: string;
  end_time: string;
  readings: GpsReading[];
  motion_readings: MotionReading[];
  upload_metadata?: UploadMetadata | null;
};

export type LegacyDrivingScore = {
  trip_id: string;
  value: number;
  source: "mock" | "external";
  scored_at: string;
};

export type DrivingScore = LegacyDrivingScore | RuleBasedScore;

export type InsufficientScoreResponse = {
  trip_id: string; scoring_status: "insufficient_data"; score: null; assessment: RuleBasedScore;
};

export interface ScoringAdapter {
  score(trip: ScoringInput): Promise<DrivingScore>;
}

export type ScoringStatus =
  | "pending"
  | "processing"
  | "completed"
  | "failed"
  | "insufficient_data";

export type ScoringFailureCode =
  | "timeout"
  | "rate_limited"
  | "service_unavailable"
  | "invalid_input"
  | "invalid_response"
  | "storage_error"
  | "scoring_failed";

export type TripScoreResponse = InsufficientScoreResponse
  | {
      trip_id: string;
      scoring_status: "completed";
      score: DrivingScore;
    }
  | {
      trip_id: string;
      scoring_status: Exclude<ScoringStatus, "completed" | "insufficient_data">;
      score: null;
      failure_code?: ScoringFailureCode;
    };

export type ScoringSubmissionResult = InsufficientScoreResponse
  | {
      trip_id: string;
      scoring_status: "completed";
      score: DrivingScore;
    }
  | {
      trip_id: string;
      scoring_status: "processing";
      score: null;
    };
