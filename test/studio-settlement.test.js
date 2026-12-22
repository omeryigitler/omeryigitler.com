const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const actor = { id: 'studio', role: 'admin', source: 'gateway' };
const initial = {
  projectId: 'p', version: 0, currency: 'EUR', total: 100099, deposit: 30000,
  received: 20000, signedOn: '', dueOn: '2026-03-20'
};

function fixture() {
  const { save } = require('../lib/studio-settlement');
  const project = { budget: 1200, currency: 'EUR', quoteId: 'q', documents: { contractReady: true } };
  const history = [];
  const db = {
    collection: name => ({ doc: id => name + '/' + (id || 'auto') }),
    runTransaction: fn => fn({
      get: key => ({ exists: key === 'projects/p', data: () => project }),
      update(key, data) { assert.equal(key, 'projects/p'); Object.assign(project, data); },
      set(key, data) { assert.equal(key, 'studio_audit/auto'); history.push(data); }
    })
  };
  const admin = { firestore: { FieldValue: { serverTimestamp: () => 123 } } };
  return { project, history, change: (patch, user = actor) => save({ ...initial, ...patch }, user, { db, admin }) };
}

function ui() {
  const source = ['project-roadmap', 'projects', 'project-modal', 'project-onboarding', 'project-maintenance', 'project-support', 'project-settlement']
    .map(name => fs.readFileSync(path.join(__dirname, '../src/admin', name + '.js'), 'utf8')).join('\n');
  return vm.runInNewContext(source + '\n;({settlementAmount, settlementSummary, projectFollowUp})', { window: {} });
}

test('amounts preserve cents and reject ambiguous amounts', () => {
  const { settlementAmount, settlementSummary } = ui();
  assert.equal(settlementAmount('103,05'), 10305);
  assert.equal(settlementAmount('0.1'), 10);
  for (const raw of ['1,000.00', '0.001', '-5', 'Infinity', '', '1e5']) assert.throws(() => settlementAmount(raw));
  assert.equal(settlementSummary(initial).balance, 80099);
  assert.equal(settlementSummary(initial).depositLeft, 10000);
  assert.equal(settlementSummary({ ...initial, received: 30001 }).depositLeft, 0);
  assert.match(settlementSummary({ ...initial, currency: 'TRY' }).balanceLabel, /800,99/);
});

test('record updates leave quote, estimate and documents untouched and audit each revision', async () => {
  const { change, project, history } = fixture();
  const first = await change({ extra: 'ignored' });
  assert.equal(first.settlement.version, 1);
  assert.equal(first.settlement.signedOn, '');
  assert.equal(first.settlement.extra, undefined);
  await assert.rejects(change({ received: 90000 }), { statusCode: 409 });
  await change({ version: 1, received: 100099, signedOn: '2025-01-02' });
  assert.equal(project.settlement.received, 100099);
  assert.equal(project.budget, 1200);
  assert.equal(project.quoteId, 'q');
  assert.equal(project.documents.contractReady, true);
  assert.equal(history.length, 2);
  assert.equal(history[0].settlement.received, 20000);
  assert.equal(history[1].actorId, actor.id);
});

test('invalid records and actors cannot write', async () => {
  const { change, history } = fixture();
  for (const user of [null, { ...actor, source: 'google' }, { ...actor, role: 'client' }])
    await assert.rejects(change({}, user), { statusCode: 401 });
  for (const patch of [{ signedOn: '2999-01-01' }, { dueOn: '2026-02-29' }, { total: 0 },
    { received: -1 }, { received: 100100 }, { deposit: 100100 }, { received: 1.5 },
    { deposit: '5' }, { currency: 'USD' }, { projectId: 'a/b' }])
    await assert.rejects(change(patch), { statusCode: 400 });
  await assert.rejects(change({ projectId: 'unknown' }), { statusCode: 404 });
  await assert.rejects(change({ currency: 'TRY' }), { statusCode: 409 });
  assert.equal(history.length, 0);
});

test('cards distinguish due today, overdue, paid and untracked projects', () => {
  const { projectFollowUp } = ui();
  const summary = (settlement, day) => projectFollowUp({ settlement }, new Date(2026, 2, day, 23, 55));
  const open = summary(initial, 20);
  assert.ok(open.queues.includes('unsigned') && open.queues.includes('balance'));
  assert.ok(open.lines.some(line => line.includes('due today')));
  assert.ok(summary(initial, 21).lines.some(line => line.includes('overdue')));
  const paid = summary({ ...initial, received: 100099, signedOn: '2025-01-02' }, 21);
  assert.ok(paid.lines.includes('Paid in full'));
  assert.deepEqual(Array.from(paid.queues), ['all', 'maintenance-none']);
  assert.deepEqual(Array.from(summary(null, 21).queues), ['all', 'maintenance-none']);
});

test('API enforces POST and existing origin policy before loading data', async () => {
  const handler = require('../api/agent');
  for (const [method, expected] of [['GET', 405], ['POST', 403]]) {
    const res = { setHeader() {}, end() {} };
    await handler({ method, query: { action: 'studio-settlement-save' },
      headers: { origin: method === 'POST' ? 'https://example.invalid' : 'https://omeryigitler.com' } }, res);
    assert.equal(res.statusCode, expected);
  }
});

test('Budget loads the linked proposal, saves cumulative totals and blocks a cancelled correction', async () => {
  const { change, history } = fixture();
  const inputs = [], nodes = {};
  const element = () => ({ dataset: {}, isConnected: true, append() {}, prepend() {},
    querySelector(selector) { return nodes[selector] ||= element(); } });
  const panel = element();
  const document = {
    getElementById() { return null; },
    querySelector: element,
    createElement(tag) {
      if (tag === 'section') return panel;
      const node = element();
      if (tag === 'input') inputs.push(node);
      return node;
    }
  };
  const currentProjectData = { id: 'p', currency: 'EUR', budget: 1200, quoteId: 'q' };
  const context = {
    document, currentTab: 'financials', editingProjectId: 'p', currentProjectData,
    systemConfirm: async () => false,
    db: { collection: () => ({ doc: () => ({ get: async () => ({
      data: () => ({ projectId: 'p', status: 'accepted', currency: 'EUR', totalPrice: 1200 })
    }) }) }) },
    fetch: async (url, options) => {
      assert.equal(url, '/api/agent?action=studio-settlement-save');
      const result = await change(JSON.parse(options.body));
      return { ok: true, json: async () => ({ ...result, ok: true }) };
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/admin/project-settlement.js'), 'utf8') +
    '\nshowSettlement();', context);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(nodes['[data-proposal]'].textContent, /accepted/);
  assert.equal(history.length, 0);
  assert.equal(inputs[0].value, '1200.00');
  inputs[2].value = '300';
  inputs[3].value = '200,50';
  panel.oninput();
  assert.match(nodes['[data-summary]'].textContent, /999\.50/);
  await nodes.button.onclick();
  assert.equal(history[0].settlement.received, 20050);
  assert.equal(panel.dataset.dirty, 'false');
  inputs[3].value = '100';
  panel.oninput();
  await nodes.button.onclick();
  assert.equal(history.length, 1);
  assert.equal(panel.dataset.dirty, 'true');
});
