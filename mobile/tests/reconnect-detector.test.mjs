import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Run the production reconnect detection with plain network-state objects,
// shaped like expo-network's state events.
function loadTs(path) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require: () => { throw new Error('Unexpected import'); } });
  return exports;
}
const { createReconnectDetector, isOnline } = loadTs('../src/services/reconnect-detector.ts');

const online = { isConnected: true, isInternetReachable: true };
const offline = { isConnected: false, isInternetReachable: false };
const wifiWithoutInternet = { isConnected: true, isInternetReachable: false };

function detector() {
  let calls = 0;
  const detect = createReconnectDetector(() => { calls += 1; });
  return { detect, calls: () => calls };
}

test('going from offline to online triggers one upload', () => {
  const d = detector();
  d.detect(offline);
  d.detect(online);
  assert.equal(d.calls(), 1);
});

test('starting online is not a reconnect', () => {
  const d = detector();
  d.detect(online);
  assert.equal(d.calls(), 0);
});

test('repeated online updates trigger only once', () => {
  const d = detector();
  d.detect(offline);
  d.detect(online);
  d.detect(online);
  d.detect({ ...online, type: 'CELLULAR' });
  assert.equal(d.calls(), 1);
});

test('each new reconnect after going offline again triggers again', () => {
  const d = detector();
  d.detect(offline);
  d.detect(online);
  d.detect(offline);
  d.detect(online);
  assert.equal(d.calls(), 2);
});

test('Wi-Fi without internet counts as offline until the internet is reachable', () => {
  const d = detector();
  d.detect(offline);
  d.detect(wifiWithoutInternet);
  assert.equal(d.calls(), 0);
  d.detect(online);
  assert.equal(d.calls(), 1);
});

test('unknown internet reachability counts as online when connected', () => {
  assert.equal(isOnline({ isConnected: true }), true);
  assert.equal(isOnline({ isConnected: false }), false);
  assert.equal(isOnline({}), false);
});
