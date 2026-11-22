import type { GpsReading } from "../types/trip";
import { distanceMetres, normalizeGps, unknownLimit, usableGps,
  type RoadLimit, type SpeedLimitProvider, type UnknownLimitReason } from "./road-speed-limits";

const FIELDS = "{projectedPoints{type,geometry{type,coordinates},properties{routeIndex,snapResult}},route{properties{id,elementType,confidence,speedLimits{value,unit,type}}}}";
const object = (value: unknown): value is Record<string, any> => value !== null && typeof value === "object" && !Array.isArray(value);

function parseResponse(data: unknown, rows: GpsReading[], fetched: string, confidence: number): RoadLimit[] {
  if (!object(data) || !Array.isArray(data.route) || !Array.isArray(data.projectedPoints) || data.projectedPoints.length !== rows.length) {
    return rows.map(row => unknownLimit(row, fetched, "invalid_response"));
  }
  return rows.map((row, index) => {
    const unknown = (reason: UnknownLimitReason) => unknownLimit(row, fetched, reason);
    const point = data.projectedPoints[index];
    if (!object(point) || !object(point.properties)) return unknown("invalid_response");
    if (point.properties.snapResult !== "Matched") return unknown("unmatched");
    const routeIndex = point.properties.routeIndex;
    if (!Number.isSafeInteger(routeIndex) || routeIndex < 0 || routeIndex >= data.route.length) return unknown("invalid_response");
    const feature = data.route[routeIndex];
    const properties = object(feature) ? feature.properties : null;
    const coordinates = object(point.geometry) ? point.geometry.coordinates : null;
    if (!object(properties) || point.geometry?.type !== "Point" || !Array.isArray(coordinates) || coordinates.length !== 2 ||
      !coordinates.every(Number.isFinite) || Math.abs(coordinates[0]) > 180 || Math.abs(coordinates[1]) > 90) return unknown("invalid_response");
    if (properties.elementType !== "Road" || !Number.isFinite(properties.confidence) ||
      properties.confidence < confidence || properties.confidence > 1 ||
      distanceMetres(row, { longitude: coordinates[0], latitude: coordinates[1] }) > 20) return unknown("uncertain_match");
    const limit = properties.speedLimits;
    if (typeof properties.id !== "string" || !properties.id.trim() || !object(limit) || limit.type !== "Maximum" ||
      !Number.isFinite(limit.value) || limit.value <= 0 || (limit.unit !== "kmph" && limit.unit !== "mph")) return unknown("missing_limit");
    const kph = limit.unit === "mph" ? limit.value * 1.609344 : limit.value;
    if (!Number.isFinite(kph)) return unknown("missing_limit");
    return { recorded_at: row.recorded_at, source: "tomtom", fetched_at: fetched, status: "known",
      limit_kph: kph,
      road_id: properties.id, confidence: properties.confidence };
  });
}

async function boundedJson(response: Response): Promise<unknown> {
  if (!response.body) throw new Error("Missing body");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > 2 * 1024 * 1024) throw new Error("Response too large");
      chunks.push(chunk.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally { await reader.cancel().catch(() => {}); }
}

export function createTomTomSpeedLimitProvider(options: {
  enabled?: boolean; apiKey?: string; fetcher?: typeof fetch; timeoutMs?: number;
  minimumConfidence?: number; maxRequests?: number; now?: () => number;
} = {}): SpeedLimitProvider {
  const fetcher = options.fetcher ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8000;
  const confidence = options.minimumConfidence ?? 0.9;
  const maxRequests = options.maxRequests ?? 50;
  const now = options.now ?? Date.now;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000 ||
    !Number.isFinite(confidence) || confidence <= 0 || confidence > 1 ||
    !Number.isSafeInteger(maxRequests) || maxRequests < 1 || maxRequests > 100) throw new Error("Invalid provider configuration.");
  return {
    async lookup(readings) {
      const rows = normalizeGps(readings);
      const fetched = new Date(now()).toISOString();
      const result = rows.map(row => unknownLimit(row, fetched, "disabled"));
      if (!options.enabled || !options.apiKey?.trim()) return result;
      const batches: number[][] = [];
      let batch: number[] = [];
      let distance = 0;
      const finish = () => { if (batch.length) batches.push(batch); batch = []; distance = 0; };
      for (let index = 0; index < rows.length; index += 1) {
        const row = rows[index];
        if (!usableGps(row)) { finish(); result[index] = unknownLimit(row, fetched, "poor_gps"); continue; }
        const previous = batch.length ? rows[batch[batch.length - 1]] : null;
        const step = previous ? distanceMetres(previous, row) : 0;
        const gap = previous && Date.parse(row.recorded_at) - Date.parse(previous.recorded_at) > 5000;
        if (gap || step > 10000) finish();
        // One-point overlap preserves the interval at bounded batch boundaries.
        else if (batch.length >= 250 || distance + step > 10000) {
          const overlap = batch[batch.length - 1]; finish(); batch.push(overlap);
        }
        if (batch.length) distance += distanceMetres(rows[batch[batch.length - 1]], row);
        batch.push(index);
      }
      finish();
      let requests = 0;
      let stopped: UnknownLimitReason | null = null;
      for (const indices of batches) {
        const points = indices.map(index => rows[index]);
        let reason: UnknownLimitReason = stopped ?? "insufficient_path";
        if (points.length >= 2 && !stopped) {
          if (requests >= maxRequests) reason = "request_budget";
          else {
            requests += 1;
            const url = new URL("https://api.tomtom.com/snapToRoads/1");
            url.searchParams.set("key", options.apiKey!);
            url.searchParams.set("fields", FIELDS);
            url.searchParams.set("vehicleType", "PassengerCar");
            url.searchParams.set("measurementSystem", "metric");
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), timeoutMs);
            try {
              const response = await fetcher(url, { method: "POST", redirect: "error", signal: controller.signal,
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ points: points.map(row => ({ type: "Feature",
                  geometry: { type: "Point", coordinates: [row.longitude, row.latitude] },
                  properties: { timestamp: row.recorded_at } })) }) });
              if (!response.ok) {
                await response.body?.cancel();
                reason = response.status === 429 ? "rate_limited" : "unavailable";
                stopped = reason;
              } else {
                let parsed: RoadLimit[];
                try { parsed = parseResponse(await boundedJson(response), points, new Date(now()).toISOString(), confidence); }
                catch { if (controller.signal.aborted) throw new Error("Timeout"); parsed = points.map(row => unknownLimit(row, fetched, "invalid_response")); }
                indices.forEach((index, offset) => {
                  const current = result[index];
                  const next = parsed[offset];
                  // Overlap disagreements are unknown, rather than choosing a road.
                  if (current.status === "known" && (next.status !== "known" || current.road_id !== next.road_id || current.limit_kph !== next.limit_kph)) {
                    result[index] = unknownLimit(rows[index], fetched, "uncertain_match");
                  } else result[index] = next;
                });
                continue;
              }
            } catch { reason = controller.signal.aborted ? "timeout" : "unavailable"; stopped = reason; }
            finally { clearTimeout(timer); }
          }
        }
        indices.forEach(index => { result[index] = unknownLimit(rows[index], fetched, reason); });
      }
      return result;
    },
  };
}

/** Not wired to live scoring until account/coverage and result storage are ready. */
export function createConfiguredSpeedLimitProvider(env: NodeJS.ProcessEnv = process.env): SpeedLimitProvider {
  return createTomTomSpeedLimitProvider({ enabled: env.TOMTOM_SPEED_LIMITS_ENABLED === "true", apiKey: env.TOMTOM_API_KEY });
}
