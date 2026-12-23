'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, 'app');

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(APP, rel), 'utf8'));
}

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

test('components manifest lists base, connection, and four action modules', () => {
  const manifest = readJson('components.json');
  assert.equal(manifest.staging, true);
  assert.equal(manifest.app.name, 'tribunl');
  assert.equal(manifest.app.label, 'Tribunl');
  assert.equal(manifest.connections.length, 1);
  assert.equal(manifest.connections[0].type, 'apiKey');
  assert.deepEqual(
    manifest.modules.map((m) => m.name),
    ['evaluateOutput', 'getVerdict', 'checkPrecedent', 'lookupReputation'],
  );
  for (const mod of manifest.modules) {
    assert.equal(mod.type, 'action');
    assert.equal(mod.connection, 'apiKey');
  }
  const files = [
    manifest.base.file,
    ...Object.values(manifest.connections[0].files),
    ...manifest.modules.flatMap((m) => Object.values(m.files)),
  ];
  for (const rel of files) {
    assert.ok(fs.existsSync(path.join(APP, rel)), `missing ${rel}`);
    readJson(rel);
  }
});

test('base carries base URL, API key header, error mapping, and log sanitize', () => {
  const base = readJson('general/base.iml.json');
  assert.equal(base.baseUrl, 'https://a2a.thetribunl.com');
  assert.equal(base.headers['x-api-key'], '{{connection.apiKey}}');
  assert.ok(base.response.error.message.includes('statusCode'));
  assert.deepEqual(base.log.sanitize, ['request.headers.x-api-key']);
});

test('connection asks for a password API key and validates with an absolute URL', () => {
  const params = readJson('connections/apiKey/apiKey.parameters.iml.json');
  assert.equal(params.length, 1);
  assert.equal(params[0].name, 'apiKey');
  assert.equal(params[0].type, 'password');
  assert.equal(params[0].required, true);
  const comm = readJson('connections/apiKey/apiKey.communication.iml.json');
  assert.ok(comm.url.startsWith('https://'));
  assert.equal(comm.headers['x-api-key'], '{{parameters.apiKey}}');
  assert.deepEqual(comm.log.sanitize, ['request.headers.x-api-key']);
});

test('evaluate communication submits SendMessage with derived idempotency key', () => {
  const comm = readJson('modules/evaluateOutput/evaluateOutput.communication.iml.json');
  assert.equal(comm.url, '/');
  assert.equal(comm.method, 'POST');
  assert.equal(comm.body.method, 'SendMessage');
  assert.ok(comm.body.id.includes('tribunl-make-'));
  assert.ok(comm.body.id.includes('sha256('));
  assert.equal(comm.body.params.message.messageId, comm.body.id);
  const output = comm.response.output;
  assert.ok(output.releasable.includes('"complete"'));
  assert.ok(output.releasable.includes('emptystring'));
  assert.ok(output.releasable.includes('appealWaived'));
  assert.ok(output.releasable.includes('parseDate'));
});

test('get verdict communication polls one task and maps the same signal', () => {
  const comm = readJson('modules/getVerdict/getVerdict.communication.iml.json');
  assert.equal(comm.method, 'GET');
  assert.equal(comm.url, '/tasks/{{parameters.taskId}}');
  assert.ok(comm.response.output.releasable.includes('"complete"'));
  const evaluate = readJson('modules/evaluateOutput/evaluateOutput.interface.iml.json');
  const get = readJson('modules/getVerdict/getVerdict.interface.iml.json');
  assert.deepEqual(get, evaluate);
  const releasable = evaluate.find((f) => f.name === 'releasable');
  assert.equal(releasable.type, 'boolean');
});

test('precedent and reputation modules are free reads that never release', () => {
  const precedent = readJson('modules/checkPrecedent/checkPrecedent.communication.iml.json');
  assert.equal(precedent.url, '/precedent');
  assert.equal(precedent.method, 'GET');
  assert.equal(precedent.response.output.releasable, false);
  const reputation = readJson('modules/lookupReputation/lookupReputation.communication.iml.json');
  assert.equal(reputation.url, '/reputation/{{parameters.agentId}}');
  assert.equal(reputation.response.output.releasable, false);
});

test('no module definition contains a payment or release endpoint', () => {
  const files = walk(APP).filter((f) => f.endsWith('.json'));
  assert.ok(files.length >= 18);
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8').toLowerCase();
    for (const banned of ['/pay', '/release', '/transfer', '/payout', 'stripe.com']) {
      assert.ok(!text.includes(banned), `${file} contains ${banned}`);
    }
  }
});

test('example blueprint branches on releasable with a fallback hold route', () => {
  const blueprint = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'examples', 'scenario-blueprint.json'), 'utf8'),
  );
  const router = blueprint.flow.find((m) => m.module === 'builtin:BasicRouter');
  assert.ok(router);
  assert.equal(router.routes.length, 2);
  const condition = router.routes[0].filter.conditions[0][0];
  assert.equal(condition.a, '{{2.releasable}}');
  assert.equal(condition.b, 'true');
  assert.equal(router.routes[1].filter.fallback, true);
  assert.ok(blueprint.stagingNote.includes('not verified as importable'));
});

test('staging copy has no banned words and no em dashes', () => {
  const banned = ['insurance', 'guarantee', 'custody', 'we hold your funds', 'risk-free'];
  const files = walk(ROOT).filter((f) => /\.(md|json|js)$/.test(f));
  for (const file of files) {
    if (file.endsWith('app-definition.test.js')) continue;
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(!text.includes('\u2014'), `${file} contains an em dash`);
    const lower = text.toLowerCase();
    for (const word of banned) {
      assert.ok(!lower.includes(word), `${file} contains banned word ${word}`);
    }
  }
});
