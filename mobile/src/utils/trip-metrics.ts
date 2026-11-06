import type { GpsReading } from '@/hooks/use-gps-capture';

const EARTH_RADIUS_M = 6_371_000;

export function haversineMeters(
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number },
) {
  const lat1 = toRadians(from.latitude);
  const lat2 = toRadians(to.latitude);
  const dLat = toRadians(to.latitude - from.latitude);
  const dLon = toRadians(to.longitude - from.longitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;

  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function distanceKm(readings: GpsReading[]) {
  let meters = 0;
  for (let i = 1; i < readings.length; i += 1) {
    meters += haversineMeters(readings[i - 1], readings[i]);
  }
  return meters / 1000;
}

export function speedKmh(speedMps: number | null | undefined) {
  if (speedMps == null || !Number.isFinite(speedMps) || speedMps < 0) {
    return 0;
  }
  return speedMps * 3.6;
}

export function formatClock(totalSeconds: number) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function formatDistanceKm(km: number) {
  return `${km.toFixed(1)} km`;
}

export function formatSpeedKmh(kmh: number) {
  return `${Math.round(kmh)} km/h`;
}

function toRadians(degrees: number) {
  return (degrees * Math.PI) / 180;
}
