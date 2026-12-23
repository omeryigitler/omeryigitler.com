const test = require('node:test');
const assert = require('node:assert/strict');
const { run } = require('../lib/studio-onboarding');
const handler = require('../api/agent');
const actor = { role: 'admin', source: 'gateway', id: 'admin01' };
const answers = { business: 'Example', email: 'test@example.invalid', goals: 'Enquiries', hosting: 'Client account' };
const create = 'studio-onboarding-create';
const revoke = 'studio-onboarding-revoke';
const check = 'onboarding-check';
const submit = 'onboarding-submit';

function fixture() {
  const docs = { 'projects/p': { studio: { brief: 'internal' } }, 'projects/q': {} };
  let clock = 12345, count = 0;
  const db = {
    collection: name => ({ doc: id => name + '/' + (id || ++count) }),
    runTransaction: fn => fn({
      get: key => ({ exists: !!docs[key], data: () => docs[key] }),
      set: (key, value) => { docs[key] = value; },
      update(key, fields) {
        for (const [path, value] of Object.entries(fields)) {
          const [name, field] = path.split('.');
          (docs[key][name] ||= {})[field] = value;
        }
      }
    })
  };
  const admin = { firestore: { FieldValue: { serverTimestamp: () => clock } } };
  const call = (action, input = {}, user = null) =>
    run(action, { projectId: 'p', ...input }, user, { db, admin }, () => clock);
  return { docs, call, advance: time => { clock += time; } };
}

test('management requires a Gateway admin and a valid project', async () => {
  const { call } = fixture();
  for (const action of [create, revoke]) {
    for (const user of [null, { ...actor, source: 'google' }, { ...actor, role: 'client' }])
      await assert.rejects(call(action, {}, user), { statusCode: 401 });
  }
  await assert.rejects(call(create, { projectId: 'bad/path' }, actor), { statusCode: 410 });
  await assert.rejects(call(create, { projectId: 'missing' }, actor), { statusCode: 410 });
});

test('cross-project, replaced, expired, malformed and revoked links fail', async () => {
  const { call, advance } = fixture();
  const first = await call(create, {}, actor);
  await assert.rejects(call(check, { ...first, projectId: 'q' }), { statusCode: 410 });
  await assert.rejects(call(check, { token: 'bad' }), { statusCode: 410 });
  const second = await call(create, {}, actor);
  await assert.rejects(call(submit, { ...first, answers }), { statusCode: 410 });
  advance(7 * 86400000);
  await assert.rejects(call(submit, { ...second, answers }), { statusCode: 410 });
  const third = await call(create, {}, actor);
  await call(revoke, {}, actor);
  await assert.rejects(call(check, third), { statusCode: 410 });
});

test('invalid input consumes nothing, a valid brief is stored once and separate from internal notes', async () => {
  const { call, docs } = fixture();
  const { token } = await call(create, {}, actor);
  assert.equal(JSON.stringify(docs).includes(token), false);
  for (const change of [{ password: 'x' }, { email: 'bad' }, { business: '  ' }, { goals: 'x'.repeat(1501) },
    { hosting: 'unknown' }, { assets: 'javascript:void(0)' }, { assets: 'https://a:b@example.invalid' }]) {
    await assert.rejects(call(submit, { token, answers: { ...answers, ...change } }), { statusCode: 400 });
  }
  assert.deepEqual(await call(check, { token }), {});
  await call(submit, { token, answers });
  assert.equal(docs['projects/p'].onboarding.answers.email, answers.email);
  assert.equal(docs['projects/p'].studio.brief, 'internal');
  assert.equal(docs['studio_onboarding/p'].tokenHash, null);
  const logs = Object.entries(docs).filter(([key]) => key.startsWith('agent_audit_logs/'));
  assert.equal(logs.length, 2);
  assert.equal(JSON.stringify(logs).includes(answers.email), false);
  await assert.rejects(call(submit, { token, answers }), { statusCode: 410 });
  await assert.rejects(call(create, {}, actor), { statusCode: 409 });
  await assert.rejects(call(revoke, {}, actor), { statusCode: 409 });
});

test('API rejects wrong method, origin, oversized JSON and unisolated preview without accessing Firebase', async t => {
  const before = { ...process.env };
  t.after(() => { process.env = before; });
  process.env = { ...before, VERCEL_ENV: 'preview', STUDIO_PREVIEW_ISOLATED: 'true' };
  async function post(action, expected, req = {}) {
    const headers = {};
    const res = { setHeader(k,v) { headers[k] = v; }, end(text) { this.body = JSON.parse(text); } };
    await handler({ method: 'POST', query: { action }, headers: { 'content-type': 'application/json' }, body: {}, ...req }, res);
    assert.equal(res.statusCode, expected);
    assert.equal(headers['Cache-Control'], 'no-store');
    assert.equal(res.body.ok, false);
  }
  await post(create, 403, { headers: { origin: 'https://example.invalid' } });
  await post(check, 405, { method: 'GET' });
  await post(check, 415, { headers: {} });
  await post(check, 410);
  await post(submit, 413, { body: { data: 'x'.repeat(65536) } });
  process.env.STUDIO_PREVIEW_ISOLATED = 'false';
  await post(submit, 503);
});
