import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Run the production error classification, sign-in request checks and retry
// schedule. Only the network and the Supabase session are replaced.
function loadTs(path) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require: () => { throw new Error('Unexpected import'); }, Headers, Response });
  return exports;
}
const { classifyUploadError, failureKindForStatus, uploadFailure } = loadTs('../src/services/upload-errors.ts');
const { createAuthenticatedRequest } = loadTs('../src/services/authenticated-request.ts');
const { createRetryPolicy, RETRY_DELAYS_MS } = loadTs('../src/services/retry-policy.ts');

const session = (id = 'account-a') => ({ access_token: 'token', user: { id } });
const auth = (value) => ({ getSession: async () => ({ data: { session: value }, error: null }) });
const kindOf = async (promise) => {
  try { await promise; } catch (error) { return classifyUploadError(error); }
  assert.fail('Expected the request to fail');
};

test('HTTP statuses map to what should happen next', () => {
  assert.equal(failureKindForStatus(401), 'sign-in-required');
  for (const status of [408, 429, 500, 502, 503]) assert.equal(failureKindForStatus(status), 'temporary', `${status}`);
  for (const status of [400, 403, 404, 409, 413]) assert.equal(failureKindForStatus(status), 'rejected', `${status}`);
});

test('errors carry their cause, and unknown errors count as temporary', () => {
  assert.equal(classifyUploadError(uploadFailure('x', 'rejected', 400)), 'rejected');
  assert.equal(classifyUploadError(new TypeError('Network request failed')), 'temporary');
  assert.equal(classifyUploadError(Object.assign(new Error('x'), { kind: 'something-else' })), 'temporary');
  assert.equal(classifyUploadError(null), 'temporary');
});

test('the real sign-in checks report sign-in and other-account failures', async () => {
  const network = () => assert.fail('Request must not reach the network');
  assert.equal(await kindOf(createAuthenticatedRequest(auth(null), network)('/trips')), 'sign-in-required');
  assert.equal(
    await kindOf(createAuthenticatedRequest(auth(session('account-b')), network)('/trips', {}, 'account-a')),
    'other-account',
  );
  const rejected = createAuthenticatedRequest(auth(session()), async () => new Response('{}', { status: 401 }));
  assert.equal(await kindOf(rejected('/trips', { method: 'POST' })), 'sign-in-required');
});

test('the retry schedule waits longer each time, then stops until reset', () => {
  const policy = createRetryPolicy();
  assert.deepEqual([policy.next(), policy.next(), policy.next()], [...RETRY_DELAYS_MS]);
  assert.equal(policy.next(), null);
  policy.reset();
  assert.equal(policy.next(), RETRY_DELAYS_MS[0]);
});
