import type { GpsReading, MotionReading } from "./trip";

export type ScoringInput = {
  trip_id: string;
  start_time: string;
  end_time: string;
  readings: GpsReading[];
  motion_readings: MotionReading[];
};

export type DrivingScore = {
  trip_id: string;
  value: number;
  source: "mock" | "external";
  scored_at: string;
};

export interface ScoringAdapter {
  score(trip: ScoringInput): Promise<DrivingScore>;
}

export type ScoringStatus =
  | "pending"
  | "processing"
  | "completed"
  | "failed";

export type TripScoreResponse =
  | {
      trip_id: string;
      scoring_status: "completed";
      score: DrivingScore;
    }
  | {
      trip_id: string;
      scoring_status: Exclude<ScoringStatus, "completed">;
      score: null;
    };