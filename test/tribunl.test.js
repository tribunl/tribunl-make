'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  checkPrecedent,
  createClient,
  deriveIdempotencyKey,
  evaluateOutput,
  getVerdict,
  lookupReputation,
  normalizeTask,
} = require('../src/tribunl');

const NOW = Date.parse('2026-12-22T12:00:00Z');

function verdictTask({ verdict = 'complete', leaf = '0xleaf', signer = '0xsigner', state = 'completed', appealDeadline = '2026-12-20T00:00:00Z' } = {}) {
  return {
    id: 'task-1',
    status: { state },
    artifacts: [
      { name: 'tribunl-verdict-text', parts: [{ text: `${verdict} summary` }] },
      {
        name: 'tribunl-verdict-data',
        parts: [
          {
            data: {
              verdict,
              leaf,
              tvfSigner: signer,
              receiptUrl: 'https://thetribunl.com/verdicts',
              checklistHash: '0xchecklist',
              appealDeadline,
              evidenceBundle: {
                jobId: 42,
                judgedAt: '2026-12-18T00:00:00Z',
                checks:
                  verdict === 'complete'
                    ? [{ id: 'claims-cited', result: 'pass', detail: 'ok' }]
                    : [{ id: 'claims-cited', result: 'fail', detail: 'unsupported claim' }],
              },
            },
          },
        ],
      },
    ],
  };
}

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  };
}

function mockClient(handler) {
  const calls = [];
  const fetchFn = async (url, options) => {
    calls.push({ url, options });
    return handler(url, options, calls.length);
  };
  return { client: createClient({ fetchFn, apiKey: 'test-key' }), calls };
}

test('complete signed final verdict is releasable on submit', async () => {
  const { client, calls } = mockClient(async () =>
    jsonResponse({ result: { task: verdictTask() } }),
  );
  const out = await evaluateOutput(
    client,
    { brief: 'Write it', deliverable: 'Done', jobType: 'research', jobValueUsd: 100 },
    { nowMs: NOW },
  );
  assert.equal(out.verdict, 'complete');
  assert.equal(out.releasable, true);
  assert.equal(out.state, 'final');
  assert.equal(out.reason, 'appeal-window-closed');
  assert.equal(out.leaf, '0xleaf');
  assert.equal(out.checklistHash, '0xchecklist');
  assert.ok(out.idempotencyKey.startsWith('tribunl-make-'));
  assert.equal(calls.length, 1);
  const submit = JSON.parse(calls[0].options.body);
  assert.equal(submit.method, 'SendMessage');
  assert.equal(submit.params.message.messageId, out.idempotencyKey);
  assert.equal(calls[0].options.headers['X-API-Key'], 'test-key');
});

test('submit that is still working returns pending and holds', async () => {
  const { client, calls } = mockClient(async () =>
    jsonResponse({ result: { task: { id: 'task-1', status: { state: 'working' }, artifacts: [] } } }),
  );
  const out = await evaluateOutput(client, { brief: 'B', deliverable: 'D' }, { nowMs: NOW });
  assert.equal(out.releasable, false);
  assert.equal(out.state, 'pending');
  assert.equal(out.reason, 'pending');
  assert.equal(out.taskId, 'task-1');
  assert.equal(calls.length, 1);
});

test('reject is never releasable and carries failed checks', async () => {
  const { client } = mockClient(async () =>
    jsonResponse({ result: { task: verdictTask({ verdict: 'reject' }) } }),
  );
  const out = await evaluateOutput(
    client,
    { brief: 'Write it', deliverable: 'Wrong', finality: 'immediate' },
    { nowMs: NOW },
  );
  assert.equal(out.verdict, 'reject');
  assert.equal(out.releasable, false);
  assert.equal(out.reason, 'reject');
  assert.equal(out.failedChecks[0].id, 'claims-cited');
});

test('complete inside appeal window holds as pending-finality', () => {
  const out = normalizeTask(
    verdictTask({ appealDeadline: '2026-12-24T00:00:00Z' }),
    { nowMs: NOW, finality: 'appeal-window' },
  );
  assert.equal(out.verdict, 'complete');
  assert.equal(out.releasable, false);
  assert.equal(out.state, 'pending-finality');
  assert.equal(out.reason, 'appeal-window');
});

test('immediate finality and appeal waiver each make signed complete releasable', () => {
  const task = verdictTask({ appealDeadline: '2026-12-24T00:00:00Z' });
  const immediate = normalizeTask(task, { nowMs: NOW, finality: 'immediate' });
  assert.equal(immediate.releasable, true);
  assert.equal(immediate.reason, 'immediate-finality');
  const waived = normalizeTask(task, { nowMs: NOW, appealWaived: true });
  assert.equal(waived.releasable, true);
  assert.equal(waived.reason, 'appeal-waived');
});

test('pending poll is not releasable', async () => {
  const { client } = mockClient(async () =>
    jsonResponse({ id: 'task-9', status: { state: 'working' }, artifacts: [] }),
  );
  const out = await getVerdict(client, { taskId: 'task-9' }, { nowMs: NOW });
  assert.equal(out.releasable, false);
  assert.equal(out.state, 'pending');
  assert.equal(out.reason, 'pending');
});

test('poll that reaches final signed complete is releasable', async () => {
  const { client, calls } = mockClient(async () => jsonResponse(verdictTask()));
  const out = await getVerdict(
    client,
    { taskId: 'task-1', idempotencyKey: 'tribunl-make-fixed', agreementId: 'agreement-1' },
    { nowMs: NOW },
  );
  assert.equal(out.releasable, true);
  assert.equal(out.idempotencyKey, 'tribunl-make-fixed');
  assert.equal(out.agreementId, 'agreement-1');
  assert.match(calls[0].url, /\/tasks\/task-1$/);
});

test('unsigned complete is not releasable', () => {
  const out = normalizeTask(verdictTask({ leaf: null, signer: null }), {
    nowMs: NOW,
    finality: 'immediate',
  });
  assert.equal(out.verdict, 'complete');
  assert.equal(out.releasable, false);
  assert.equal(out.reason, 'unsigned-verdict');
  assert.equal(out.signed, false);
});

test('malformed terminal response holds', () => {
  const out = normalizeTask({ id: 'task-2', status: { state: 'completed' }, artifacts: [] }, { nowMs: NOW });
  assert.equal(out.releasable, false);
  assert.equal(out.reason, 'malformed-response');
});

test('unknown verdict and judge error hold', () => {
  const unknown = normalizeTask(verdictTask({ verdict: 'maybe' }), { nowMs: NOW, finality: 'immediate' });
  assert.equal(unknown.releasable, false);
  assert.equal(unknown.reason, 'unknown-verdict');
  const failed = normalizeTask({ id: 'task-3', status: { state: 'failed' }, artifacts: [] }, { nowMs: NOW });
  assert.equal(failed.releasable, false);
  assert.equal(failed.reason, 'judge-error');
  const payment = normalizeTask({ id: 'task-4', status: { state: 'input-required' }, artifacts: [] }, { nowMs: NOW });
  assert.equal(payment.releasable, false);
  assert.equal(payment.reason, 'payment-required');
});

test('HTTP error fails closed by default and throws when failClosed is false', async () => {
  const { client } = mockClient(async () => jsonResponse({ message: 'nope' }, 500));
  const out = await evaluateOutput(client, { brief: 'B', deliverable: 'D' }, { nowMs: NOW });
  assert.equal(out.releasable, false);
  assert.equal(out.state, 'held');
  assert.match(out.detail, /nope/);
  await assert.rejects(
    evaluateOutput(client, { brief: 'B', deliverable: 'D', failClosed: false }, { nowMs: NOW }),
    /nope/,
  );
  const poll = await getVerdict(client, { taskId: 'task-1' }, { nowMs: NOW });
  assert.equal(poll.releasable, false);
  assert.equal(poll.state, 'held');
});

test('non-JSON response fails closed as malformed', async () => {
  const { client } = mockClient(async () => ({
    ok: true,
    status: 200,
    text: async () => 'not json',
  }));
  const out = await evaluateOutput(client, { brief: 'B', deliverable: 'D' }, { nowMs: NOW });
  assert.equal(out.releasable, false);
  assert.equal(out.reason, 'malformed-response');
});

test('idempotency derivation is stable and input-sensitive', () => {
  const base = { brief: 'B', deliverable: 'D', checklistId: 'core-research', agreementId: 'a1' };
  const a = deriveIdempotencyKey(base);
  const b = deriveIdempotencyKey({ ...base });
  assert.equal(a, b);
  assert.ok(a.startsWith('tribunl-make-'));
  assert.notEqual(a, deriveIdempotencyKey({ ...base, deliverable: 'D2' }));
  assert.notEqual(a, deriveIdempotencyKey({ ...base, brief: 'B2' }));
  assert.notEqual(a, deriveIdempotencyKey({ ...base, checklistId: 'core-code' }));
  assert.notEqual(a, deriveIdempotencyKey({ ...base, agreementId: 'a2' }));
});

test('supplied idempotency key is used as supplied', async () => {
  const { client, calls } = mockClient(async () =>
    jsonResponse({ result: { task: verdictTask() } }),
  );
  const out = await evaluateOutput(
    client,
    { brief: 'B', deliverable: 'D', idempotencyKey: 'caller-key-1' },
    { nowMs: NOW },
  );
  assert.equal(out.idempotencyKey, 'caller-key-1');
  const submit = JSON.parse(calls[0].options.body);
  assert.equal(submit.id, 'caller-key-1');
});

test('precedent and reputation use free read endpoints and never release', async () => {
  const { client, calls } = mockClient(async (url) =>
    url.includes('/precedent')
      ? jsonResponse({ denominator: { matched: 1 }, results: [{ outcome: 'reject' }] })
      : jsonResponse({ alias: 'vault-007', complete: 4, total: 6 }),
  );
  const precedent = await checkPrecedent(client, { rubric: 'core-research', check: 'claims-cited' });
  assert.equal(precedent.releasable, false);
  assert.equal(precedent.precedent.results.length, 1);
  assert.match(calls[0].url, /\/precedent\?/);
  assert.match(calls[0].url, /outcome=reject/);
  assert.equal(calls[0].options.headers['X-API-Key'], undefined);
  const reputation = await lookupReputation(client, { agentId: 'vault-007' });
  assert.equal(reputation.releasable, false);
  assert.equal(reputation.reputation.alias, 'vault-007');
  assert.match(calls[1].url, /\/reputation\/vault-007$/);
});
