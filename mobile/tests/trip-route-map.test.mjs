import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/utils/trip-route-map.ts', import.meta.url), 'utf8')
  .replace("import type { GpsReading } from '@/types/trip';", '');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
const { buildTripRouteMap, filterReadingsByMinimumDistance } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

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
