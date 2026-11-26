import type { GpsReading } from '@/types/trip';

export type PlotPoint = GpsReading & { left: `${number}%`; top: `${number}%` };

const EARTH_RADIUS_METRES = 6_371_000;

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

export function buildTripRouteMap(readings: GpsReading[]) {
  if (readings.length === 0) return { points: [] as PlotPoint[], highSpeed: [] as PlotPoint[] };
  const latitudes = readings.map((point) => point.latitude);
  const longitudes = readings.map((point) => point.longitude);
  const minLat = Math.min(...latitudes);
  const maxLat = Math.max(...latitudes);
  const minLon = Math.min(...longitudes);
  const maxLon = Math.max(...longitudes);
  const latRange = maxLat - minLat || 1;
  const lonRange = maxLon - minLon || 1;
  const points: PlotPoint[] = readings.map((point) => ({
    ...point,
    left: `${8 + ((point.longitude - minLon) / lonRange) * 84}%`,
    top: `${8 + ((maxLat - point.latitude) / latRange) * 84}%`,
  }));
  return { points, highSpeed: points.filter((point) => (point.speed_mps ?? 0) >= 30) };
}
