import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/utils/trip-route-map.ts', import.meta.url), 'utf8')
  .replace("import type { GpsReading } from '@/types/trip';", '');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
const { buildTripRouteMap, filterReadingsByMinimumDistance, highSpeedMarkerReadings, orderReadingsByTime } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

const recordedAt = (second) => `2026-11-22T15:00:${String(second).padStart(2, '0')}Z`;

test('sample phone trip stays inside the route map and preserves start/end order', () => {
  const readings = [
    { recorded_at: recordedAt(0), latitude: 43.6532, longitude: -79.3832, speed_mps: 0 },
    { recorded_at: recordedAt(1), latitude: 43.6540, longitude: -79.3810, speed_mps: 12 },
    { recorded_at: recordedAt(2), latitude: 43.6552, longitude: -79.3790, speed_mps: 18 },
  ];
  const result = buildTripRouteMap(readings);
  assert.equal(result.points.length, 3);
  assert.equal(result.points[0].recorded_at, recordedAt(0));
  assert.equal(result.points.at(-1).recorded_at, recordedAt(2));
  for (const point of result.points) {
    const left = Number.parseFloat(point.left);
    const top = Number.parseFloat(point.top);
    assert.ok(left >= 8 && left <= 92);
    assert.ok(top >= 8 && top <= 92);
  }
});

test('high-speed phone samples are marked while missing speeds are safe', () => {
  const readings = [
    { recorded_at: recordedAt(0), latitude: 43.65, longitude: -79.38 },
    { recorded_at: recordedAt(1), latitude: 43.65, longitude: -79.38, speed_mps: 29.9 },
    { recorded_at: recordedAt(2), latitude: 43.65, longitude: -79.38, speed_mps: 30 },
  ];
  assert.deepEqual(buildTripRouteMap(readings).highSpeed.map((point) => point.recorded_at), [recordedAt(2)]);
});

test('empty recordings produce an explicit empty map', () => {
  assert.deepEqual(buildTripRouteMap([]), { points: [], highSpeed: [] });
});

test('route coordinates are kept only after moving at least 50 metres', () => {
  const readings = [
    { recorded_at: recordedAt(0), latitude: 43.6532, longitude: -79.3832 },
    { recorded_at: recordedAt(1), latitude: 43.6533, longitude: -79.3832 },
    { recorded_at: recordedAt(2), latitude: 43.6538, longitude: -79.3832 },
    { recorded_at: recordedAt(3), latitude: 43.6540, longitude: -79.3832 },
  ];

  assert.deepEqual(
    filterReadingsByMinimumDistance(readings, 50).map((reading) => reading.recorded_at),
    [recordedAt(0), recordedAt(2)],
  );
});

test('points saved out of order are drawn in recording order', () => {
  const readings = [
    { recorded_at: recordedAt(2), latitude: 43.6552, longitude: -79.3790 },
    { recorded_at: recordedAt(0), latitude: 43.6532, longitude: -79.3832 },
    { recorded_at: recordedAt(1), latitude: 43.6540, longitude: -79.3810 },
  ];
  assert.deepEqual(orderReadingsByTime(readings).map((r) => r.recorded_at), [recordedAt(0), recordedAt(1), recordedAt(2)]);
  const { points } = buildTripRouteMap(readings);
  assert.equal(points[0].recorded_at, recordedAt(0));
  assert.equal(points.at(-1).recorded_at, recordedAt(2));
});

test('a long trip draws fewer dots but always keeps its start and end', () => {
  // 600 points about 1.1 m apart along a line: one dot per 50 m, plus the end
  const readings = Array.from({ length: 600 }, (_, i) => ({
    recorded_at: new Date(Date.UTC(2026, 10, 22, 15, 0, 0) + i * 1000).toISOString(),
    latitude: 43.65 + i * 0.00001, longitude: -79.38,
  }));
  const { points } = buildTripRouteMap(readings, { minimumDistanceMetres: 50 });
  assert.ok(points.length < 30, `expected few dots, got ${points.length}`);
  assert.equal(points[0].recorded_at, readings[0].recorded_at);
  assert.equal(points.at(-1).recorded_at, readings.at(-1).recorded_at);
});

test('a long fast stretch gets spaced-out high-speed markers, not one per point', () => {
  // 300 readings at 33 m/s, 33 m apart: about 10 km of highway
  const readings = Array.from({ length: 300 }, (_, i) => ({
    recorded_at: new Date(Date.UTC(2026, 10, 22, 15, 0, 0) + i * 1000).toISOString(),
    latitude: 43.65 + i * 0.0003, longitude: -79.38, speed_mps: 33,
  }));
  const markers = highSpeedMarkerReadings(readings);
  assert.ok(markers.length > 1 && markers.length <= 45, `expected about 40 markers, got ${markers.length}`);
});
