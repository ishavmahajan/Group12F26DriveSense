import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/services/score-validation.ts', import.meta.url), 'utf8')
  .replace("import type { TripScore } from '@/types/trip';", '');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
const { isTripScore } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

const tripId = 'trip-a';
const completed = (overrides = {}) => ({
  trip_id: tripId,
  scoring_status: 'completed',
  score: { trip_id: tripId, value: 86, source: 'external', scored_at: '2026-11-22T12:00:00Z' },
  ...overrides,
});

test('accepts completed, pending, processing and failed score responses', () => {
  assert.equal(isTripScore(completed(), tripId), true);
  for (const scoring_status of ['pending', 'processing', 'failed']) {
    assert.equal(isTripScore({ trip_id: tripId, scoring_status, score: null }, tripId), true);
  }
});

test('rejects another account trip response and malformed scores', () => {
  assert.equal(isTripScore(completed(), 'trip-owned-by-account-b'), false);
  assert.equal(isTripScore(completed({ score: { ...completed().score, value: 101 } }), tripId), false);
  assert.equal(isTripScore(completed({ score: { ...completed().score, trip_id: 'other-trip' } }), tripId), false);
  assert.equal(isTripScore(completed({ score: null }), tripId), false);
});

test('keeps mock scores visibly identifiable', () => {
  assert.equal(isTripScore(completed({ score: { ...completed().score, source: 'mock' } }), tripId), true);
  assert.equal(isTripScore(completed({ score: { ...completed().score, source: 'unlabelled' } }), tripId), false);
});
