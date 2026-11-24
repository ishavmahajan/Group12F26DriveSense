import type { RouteReading } from '@/types/trip';

type PlotPoint = { left: `${number}%`; top: `${number}%` };

export function plotTripRoute(readings: RouteReading[]): PlotPoint[] {
  if (!readings.length) return [];

  const origin = readings[0].longitude;
  const meanLatitude = readings.reduce((sum, reading) => sum + reading.latitude, 0) / readings.length;
  const longitudeScale = Math.cos(meanLatitude * Math.PI / 180);
  const coordinates = readings.map(({ latitude, longitude }) => ({
    x: ((longitude - origin + 540) % 360 - 180) * longitudeScale,
    y: latitude,
  }));
  const xs = coordinates.map(({ x }) => x);
  const ys = coordinates.map(({ y }) => y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const span = Math.max(maxX - minX, maxY - minY) || 1;

  return coordinates.map(({ x, y }) => ({
    left: `${50 + 84 * (x - centerX) / span}%`,
    top: `${50 - 84 * (y - centerY) / span}%`,
  }));
}
