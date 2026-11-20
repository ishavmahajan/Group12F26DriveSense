import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

// Load the real controller (it has no Expo imports) the same way auth.test.mjs does
const source = readFileSync(new URL('../src/services/trip-location-controller.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
const { createTripLocationController } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

// A stand-in for the phone's background location task. A start can be held
// open with a gate, to recreate a start that is still pending.
function fakeNative() {
  const state = { running: false, starts: 0, stops: 0, gates: [] };
  const native = {
    isRunning: async () => state.running,
    start: () => {
      state.starts += 1;
      const gate = state.gates.shift() ?? Promise.resolve();
      return gate.then(() => { state.running = true; });
    },
    stop: async () => { state.stops += 1; state.running = false; },
  };
  return { state, native };
}
function gate() {
  let open;
  const promise = new Promise((resolve) => { open = resolve; });
  return { promise, open };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test('a screen that closes while its start is pending cannot stop a newer trip (PR #33 review)', async () => {
  const { state, native } = fakeNative();
  const startA = gate();
  state.gates.push(startA.promise);
  const controller = createTripLocationController(native);
  const received = { a: [], b: [] };

  const a = controller.start((locations) => received.a.push(...locations));
  await settle(); // A's native start is now pending
  void controller.stop(a.token); // A's Home screen closes (unmount)
  const b = controller.start((locations) => received.b.push(...locations)); // B starts right away
  startA.open(); // A's native start finishes late
  await assert.rejects(a.started, /superseded/);
  // A's cancellation cleanup arrives after B's start (the order from the review)
  void controller.stop(a.token);

  await b.started;
  await settle();
  assert.equal(state.running, true, "B's background task must still be running");
  controller.deliver(['fix-1']);
  assert.deepEqual(received, { a: [], b: ['fix-1'] });
});

test("a stale token's stop is ignored once a newer trip owns the task", async () => {
  const { state, native } = fakeNative();
  const controller = createTripLocationController(native);
  const a = controller.start(() => {});
  await a.started;
  const b = controller.start(() => {});
  await b.started;
  await controller.stop(a.token);
  assert.equal(state.running, true);
  await controller.stop(b.token);
  assert.equal(state.running, false);
});

test('Stop Trip stops the task and no later locations reach the old trip', async () => {
  const { state, native } = fakeNative();
  const controller = createTripLocationController(native);
  const received = [];
  const trip = controller.start((locations) => received.push(...locations));
  await trip.started;
  await controller.stop(trip.token);
  controller.deliver(['late-fix']);
  assert.equal(state.running, false);
  assert.deepEqual(received, []);
});

test('repeated quick start/stop never leaves the task running or two listeners', async () => {
  const { state, native } = fakeNative();
  const controller = createTripLocationController(native);
  const received = [];
  const pending = [];
  for (let i = 0; i < 5; i += 1) {
    const trip = controller.start((locations) => received.push(`${i}:${locations[0]}`));
    pending.push(trip.started.catch(() => {}));
    pending.push(controller.stop(trip.token));
  }
  await Promise.all(pending);
  assert.equal(state.running, false);
  controller.deliver(['fix']);
  assert.deepEqual(received, []);

  const last = controller.start((locations) => received.push(`last:${locations[0]}`));
  await last.started;
  controller.deliver(['fix']);
  assert.deepEqual(received, ['last:fix']); // exactly one listener
});

test('a failed native start (Expo Go) rejects and leaves nothing running', async () => {
  const controller = createTripLocationController({
    isRunning: async () => false,
    start: async () => { throw new Error('Not supported in Expo Go'); },
    stop: async () => {},
  });
  const trip = controller.start(() => {});
  await assert.rejects(trip.started, /Expo Go/);
  await controller.stop(trip.token);
});
