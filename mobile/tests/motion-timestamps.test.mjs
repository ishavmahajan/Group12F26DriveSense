import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';
const source = ts.transpileModule(readFileSync(new URL('../src/services/motion-timestamps.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { createMotionTimestamps } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const now = Date.UTC(2026, 10, 23, 12);
const row = (seconds, received = now) => ({ recorded_at: new Date(received).toISOString(), sensor_timestamp_s: seconds, received_at_ms: received });

test('batched callbacks retain native measurement intervals instead of identical arrival times', () => {
  const clock = createMotionTimestamps(), rows = [100, 100.1, 100.2].map(time => row(time)), original = structuredClone(rows);
  rows.forEach(value => clock.observe(value.sensor_timestamp_s, value.received_at_ms));
  const mapped = clock.normalize(rows).map(value => Date.parse(value.recorded_at));
  assert.deepEqual(mapped, [now - 200, now - 100, now]); assert.deepEqual(rows, original);
});

test('late callbacks do not stretch elapsed measurement time or create future timestamps', () => {
  const clock = createMotionTimestamps(), rows = [row(100), row(100.1, now + 500), row(100.2, now + 505)];
  rows.forEach(value => clock.observe(value.sensor_timestamp_s, value.received_at_ms));
  assert.deepEqual(clock.normalize(rows).map(value => Date.parse(value.recorded_at)), [now, now + 100, now + 200]);
});

test('real native timestamp collisions remain collisions rather than invented one-millisecond increments', () => {
  const clock = createMotionTimestamps(), rows = [row(100), row(100)]; clock.observe(100, now);
  assert.equal(clock.normalize(rows)[0].recorded_at, clock.normalize(rows)[1].recorded_at);
});

test('missing or invalid native clocks preserve callback timestamps and each recording gets a fresh anchor', () => {
  const clock = createMotionTimestamps(); clock.observe(NaN, now); clock.observe(-1, now);
  const noNative = { recorded_at: new Date(now).toISOString() };
  assert.deepEqual(clock.normalize([noNative]), [noNative]);
  clock.observe(100, now);
  const next = createMotionTimestamps(); next.observe(200, now + 10000);
  assert.equal(next.normalize([row(200, now + 10000)])[0].recorded_at, new Date(now + 10000).toISOString());
});
