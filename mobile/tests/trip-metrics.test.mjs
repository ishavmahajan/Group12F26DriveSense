import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/utils/trip-metrics.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
const { distanceKm, formatDistanceKm, formatSpeedKmh, liveSpeedKmh } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`
);

function reading(seconds, longitude, speed_mps = null) {
  return { recorded_at: new Date(seconds * 1000).toISOString(), latitude: 0, longitude, speed_mps, accuracy_m: 5 };
}

test('short routes show metres and estimate missing speed despite duplicate timestamps', () => {
  const readings = [reading(0, 0), reading(4, 0.0002), reading(4, 0.0002)];
  assert.equal(formatDistanceKm(distanceKm(readings)), '22 m');
  assert.equal(formatSpeedKmh(liveSpeedKmh(readings)), '20 km/h');
});

test('device speed takes precedence, including zero', () => {
  assert.equal(liveSpeedKmh([reading(0, 0), reading(4, 0.0002, 0)]), 0);
});

test('speed remains unavailable when fixes share a timestamp or are too far apart in time', () => {
  assert.equal(liveSpeedKmh([reading(0, 0), reading(0, 0.0002)]), null);
  assert.equal(liveSpeedKmh([reading(0, 0), reading(11, 0.0002)]), null);
});
