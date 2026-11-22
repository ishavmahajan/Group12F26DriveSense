import type { GpsReading } from '@/types/trip';

export type PlotPoint = GpsReading & { left: `${number}%`; top: `${number}%` };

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
