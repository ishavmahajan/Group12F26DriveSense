import type { GpsReading } from '@/types/trip';

export type PlotPoint = GpsReading & { left: `${number}%`; top: `${number}%` };

const EARTH_RADIUS_METRES = 6_371_000;

// 30 m/s is 108 km/h
export const HIGH_SPEED_THRESHOLD_MPS = 30;
// High-speed markers are kept at least this far apart, so a long fast stretch
// shows a few markers instead of one per GPS point
export const HIGH_SPEED_MARKER_SPACING_METRES = 250;

// GPS points in the order they were recorded. Saved points can come back from
// the database in any order, and drawing them out of order zig-zags the route.
// Points with an unreadable time go last, keeping their original order.
export function orderReadingsByTime(readings: GpsReading[]): GpsReading[] {
  return readings
    .map((reading, index) => {
      const ms = Date.parse(reading.recorded_at);
      return { reading, index, ms: Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY };
    })
    .sort((a, b) => (a.ms === b.ms ? a.index - b.index : a.ms - b.ms))
    .map(({ reading }) => reading);
}

// Where to put high-speed markers: readings at or above 108 km/h, spaced out
export function highSpeedMarkerReadings(orderedReadings: GpsReading[]): GpsReading[] {
  return filterReadingsByMinimumDistance(
    orderedReadings.filter((reading) => (reading.speed_mps ?? 0) >= HIGH_SPEED_THRESHOLD_MPS),
    HIGH_SPEED_MARKER_SPACING_METRES,
  );
}

export function filterReadingsByMinimumDistance(
  readings: GpsReading[],
  minimumDistanceMetres: number,
): GpsReading[] {
  if (readings.length < 2 || minimumDistanceMetres <= 0) return readings;

  const filtered = [readings[0]];
  for (const reading of readings.slice(1)) {
    const previous = filtered[filtered.length - 1];
    if (distanceInMetres(previous, reading) >= minimumDistanceMetres) {
      filtered.push(reading);
    }
  }
  return filtered;
}

function distanceInMetres(from: GpsReading, to: GpsReading): number {
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const latitudeDelta = toRadians(to.latitude - from.latitude);
  const longitudeDelta = toRadians(to.longitude - from.longitude);
  const fromLatitude = toRadians(from.latitude);
  const toLatitude = toRadians(to.latitude);
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(fromLatitude) * Math.cos(toLatitude) * Math.sin(longitudeDelta / 2) ** 2;

  return EARTH_RADIUS_METRES * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

// Positions for the simple (non-Google) route map. Points are put in recording
// order first. Pass a minimum distance to draw fewer dots on long trips; the
// start and end points are always kept.
export function buildTripRouteMap(
  readings: GpsReading[],
  { minimumDistanceMetres = 0 }: { minimumDistanceMetres?: number } = {},
) {
  if (readings.length === 0) return { points: [] as PlotPoint[], highSpeed: [] as PlotPoint[] };
  const ordered = orderReadingsByTime(readings);
  const latitudes = ordered.map((point) => point.latitude);
  const longitudes = ordered.map((point) => point.longitude);
  const minLat = Math.min(...latitudes);
  const maxLat = Math.max(...latitudes);
  const minLon = Math.min(...longitudes);
  const maxLon = Math.max(...longitudes);
  const latRange = maxLat - minLat || 1;
  const lonRange = maxLon - minLon || 1;
  const project = (point: GpsReading): PlotPoint => ({
    ...point,
    left: `${8 + ((point.longitude - minLon) / lonRange) * 84}%`,
    top: `${8 + ((maxLat - point.latitude) / latRange) * 84}%`,
  });

  const plotted = filterReadingsByMinimumDistance(ordered, minimumDistanceMetres);
  const last = ordered[ordered.length - 1];
  if (plotted[plotted.length - 1] !== last) plotted.push(last); // always show the end
  return { points: plotted.map(project), highSpeed: highSpeedMarkerReadings(ordered).map(project) };
}
