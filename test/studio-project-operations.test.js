const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const fixture = require('./helpers/studio-project-fixture.cjs');
const { run } = require('../lib/studio-projects');
const { save } = require('../lib/studio-settlement');

const source = ['project-roadmap', 'projects', 'project-onboarding', 'project-maintenance', 'project-support',
  'project-settlement', 'project-operations', 'project-costs', 'project-modal']
  .map(name => fs.readFileSync(path.join(__dirname, '../src/admin', name + '.js'), 'utf8')).join('\n');
const ui = vm.runInNewContext(source + '\n;({mergeProjectEdit, projectEvents, projectExport, projectMargin, projectNextAction, projectDailyWork, dailyWorkView})', { window: {} });
const now = new Date(2026, 11, 23, 12);
const plain = data => JSON.parse(JSON.stringify(data));
const create = () => ({ operation: 'create', currency: 'EUR', status: 'active', requestId: randomUUID(), projectName: 'Alpha',
  newClient: true, clientName: 'Example', clientEmail: 'demo@example.invalid', dueDate: '2026-12-29',
  studio: { template: 'landing', launch: { mobile: true }, accounts: { github: { reference: 'example/site' } } } });
const expense = { operation: 'add-cost', projectId: 'a', amount: 1250, category: 'Hosting', currency: 'EUR', version: 0, date: '2026-12-22' };
const terms = { projectId: 'a', currency: 'EUR', total: 10000, deposit: 2000, signedOn: '', dueOn: '', paymentOn: '2020-01-02' };

test('only a gateway admin can operate on projects, and credentials are rejected', async () => {
  const f = fixture();
  for (const user of [null, { ...f.actor, source: 'other' }, { ...f.actor, role: 'reader' }])
    await assert.rejects(run(create(), user, f), { code: 'authentication_required' });
  for (const input of [{ api_key: 'forbidden' }, { reference: 'https://example.invalid/?access=private' }])
    await assert.rejects(run({ ...create(), studio: { accounts: { domain: input } } }, f.actor, f), { code: 'invalid_field' });
  await assert.rejects(run({ ...create(), dueDate: '2027-02-29' }, f.actor, f), { code: 'invalid_date' });
  assert.equal(f.rows.size, 0);
});

test('manual creation is explicit, idempotent and preserves client links and checklist', async () => {
  const f = fixture(), form = create();
  const call = body => run(body, f.actor, f);
  await assert.rejects(call({ ...form, newClient: false }), { code: 'invalid_choice' });
  const a = await call(form);
  assert.equal((await call(form)).projectId, a.projectId);
  await assert.rejects(call({ ...create(), allowSeparate: 'false' }), { code: 'duplicate_client' });
  await assert.rejects(call({ ...create(), clientId: a.clientId }), { code: 'invalid_choice' });
  const b = await call({ ...create(), projectName: 'Beta', newClient: false, clientId: a.clientId, clientName: 'Wrong' });
  assert.equal(b.clientName, 'Example');
  assert.deepEqual(f.rows.get('clients/' + a.clientId).projectIds, [a.projectId, b.projectId]);
  assert.deepEqual(f.rows.get('projects/' + a.projectId).studio, form.studio);
  assert.equal([...f.rows.keys()].filter(k => k.startsWith('clients/')).length, 1);
});

test('trash preserves references and history, blocks writes and revokes an open invitation permanently', async () => {
  const f = fixture(), key = 'projects/a';
  f.seed(key, { clientId: 'x', quoteId: 'q', currency: 'EUR', onboarding: { status: 'pending', expiresAt: 123 } });
  f.seed('projects/b', { clientId: 'y' });
  const op = (operation, version) => run({ projectId: 'a', operation, version }, f.actor, f);
  await op('trash', 0);
  assert.equal(f.rows.get('studio_onboarding/a').tokenHash, null);
  await assert.rejects(run(expense, f.actor, f), { code: 'project_state' });
  await assert.rejects(save({ ...terms, received: 0, version: 0 }, f.actor, f), { code: 'project_in_trash' });
  await assert.rejects(op('restore', 0), { code: 'stale_project' });
  await op('restore', 1);
  await assert.rejects(op('trash', 0), { code: 'stale_project' });
  const project = f.rows.get(key);
  assert.deepEqual([project.clientId, project.quoteId, project.trashedAt, project.onboarding.status], ['x','q',null,'revoked']);
  assert.deepEqual(f.rows.get('projects/b'), { clientId: 'y' });
  assert.deepEqual(project.operationLog.map(e => e.type), ['trash', 'restore']);
});

test('recovery requires the same project and revision, snapshots the prior state and protects independent history', async () => {
  const f = fixture();
  const op = (operation, projectId, extra) => run({ operation, projectId, ...extra }, f.actor, f);
  f.seed('projects/a', { projectName: 'First', studio: { notes: 'old', launch: { seo: true } } });
  f.seed('projects/b', { projectName: 'Other' });
  const { backupId } = await op('backup', 'a');
  const initial = await op('backups', 'a');
  const other = await op('backups', 'b');
  await assert.rejects(op('recover', 'b', { backupId, revision: other.revision }), { code: 'missing_backup' });
  const independent = { clientId: 'c', settlement: { received: 33 }, supportRequests: { x: {} }, roadmap: { p_init: { done: true } } };
  f.seed('projects/a', { ...f.rows.get('projects/a'), ...independent, projectName: 'Second', dueDate: '2027-02-01',
    studio: { notes: 'new', extended: 'keep' } });
  await assert.rejects(op('recover', 'a', { backupId, revision: initial.revision }), { code: 'stale_project' });
  const result = await op('recover', 'a', { backupId, revision: (await op('backups', 'a')).revision });
  const restored = f.rows.get('projects/a');
  assert.deepEqual(restored.studio, { notes: 'old', launch: { seo: true }, extended: 'keep' });
  for (const [key, val] of Object.entries(independent)) assert.deepEqual(restored[key], val);
  assert.equal(restored.dueDate, undefined);
  assert.equal(restored.projectName, 'First');
  assert.equal(f.rows.get('studio_project_backups/a/versions/' + result.backupId).fields.projectName, 'Second');
  assert.deepEqual(f.rows.get('projects/b'), { projectName: 'Other' });
});

test('payment history retains opening balance and records only deltas, including a signed correction', async () => {
  const f = fixture();
  f.seed('projects/a', { currency: 'EUR', settlement: { currency: 'EUR', received: 500, version: 1 } });
  const pay = (version, received, paymentKind, extra) => save({ ...terms, version, received, paymentKind, ...extra }, f.actor, f);
  await assert.rejects(pay(1, 2000, 'deposit', { paymentOn: '2999-01-01' }), { code: 'invalid_date' });
  await assert.rejects(pay(1, 2000, 'final'), { code: 'invalid_payment' });
  await pay(1, 2000, 'deposit');
  await pay(2, 5500, 'interim');
  await pay(3, 5500, 'payment');
  await assert.rejects(pay(4, 5000, 'payment'), { code: 'invalid_payment' });
  await pay(4, 5000, 'correction');
  const { settlement } = await pay(5, 10000, 'final');
  assert.deepEqual(settlement.payments.map(p => [p.kind, p.amount]),
    [['opening',500],['deposit',1500],['interim',3500],['correction',-500],['final',5000]]);
  assert.equal(settlement.payments[0].date, '');
  assert.equal(settlement.payments.reduce((sum, p) => sum + p.amount, 0), settlement.received);
});

test('costs can be voided and never change receipts or charge maintenance and renewal fees', async () => {
  const f = fixture(), settlement = { total: 10000, received: 1500, currency: 'EUR' };
  f.seed('projects/a', { settlement, studio: { maintenance: { feeMinor: 5000 }, accounts: { domain: { renewalFeeMinor: 900 } } } });
  const change = patch => run({ ...expense, ...patch }, f.actor, f, now.getTime());
  for (const patch of [{ amount: -1 }, { amount: 0.1 }, { date: '2026-12-24' }, { currency: 'TRY' }]) await assert.rejects(change(patch));
  await change({});
  await assert.rejects(change({}), { code: 'stale_costs' });
  assert.deepEqual(plain(ui.projectMargin(f.rows.get('projects/a'))), { currency: 'EUR', costs: 1250, margin: 8750, cash: 250 });
  await change({ operation: 'void-cost', version: 1, entryId: '1' });
  const p = f.rows.get('projects/a');
  assert.equal(ui.projectMargin(p).costs, 0);
  assert.equal(p.expenses.entries.length, 1);
  assert.deepEqual(p.settlement, settlement);
  assert.equal(ui.projectMargin({ ...p, expenses: { currency: 'TRY' } }), null);
});

test('concurrent Studio edits merge unrelated fields and reject changes to the same section or trash version', () => {
  const old = { studio: { notes: 'before', accounts: { domain: { owner: 'client' } }, launch: { mobile: false } } };
  const fresh = { studio: { ...old.studio, accounts: { domain: { owner: 'studio' } }, launch: { seo: true } } };
  const edit = state => ui.mergeProjectEdit(old, state, { studio: { ...old.studio, notes: 'ours', launch: { mobile: true } } },
    ['studio-notes','launch-mobile'], now.toISOString());
  assert.deepEqual(plain(edit(fresh).studio), { notes: 'ours', accounts: fresh.studio.accounts, launch: { seo: true, mobile: true } });
  assert.throws(() => edit({ studio: { notes: 'theirs' } }), { code: 'stale-project' });
  assert.throws(() => edit({ ...fresh, trashVersion: 2 }), { code: 'stale-project' });
});

test('reminders count each dated task through day seven and preserve priority, project scope and archived delivery rules', () => {
  const data = { dueDate: '2026-12-22', studio: { handover: { access: true, billing: true, delivery: true, signoff: true } } };
  assert.equal(ui.projectNextAction(data, now).section, 'delivery');
  const settlement = { ...terms, dueOn: '2026-12-20', received: 0 };
  assert.equal(ui.projectNextAction({ ...data, settlement }, now).tab, 'financials');
  assert.equal(ui.projectNextAction({ ...data, status: 'completed' }, now), null);
  assert.equal(ui.projectDailyWork('trash', { ...data, trashedAt: 1 }, now).length, 0);
  const items = ['2026-12-22','2026-12-23','2026-12-30','2026-12-31',''].flatMap((dueDate,i) =>
    ui.projectDailyWork('p' + i, { ...data, dueDate }, now));
  const view = ui.dailyWorkView(items, { date: 'reminders' });
  assert.equal(view.reminderCount, 3);
  assert.deepEqual(view.items.map(item => item.days), [-1,0,7]);
});

test('timeline uses recorded events and JSON excludes contact details, secrets and authentication data', () => {
  const data = { projectName: 'Fixture', clientEmail: 'hidden', studio: { notes: 'ok', key: 'hidden', password: 'hidden' },
    onboarding: { token: 'hidden' }, workflowHistory: [{ stage: 'lead', at: '2025-01-02' }],
    operationLog: [{ type: 'backup', at: '2025-02-02' }], settlement: { updatedBy: 'hidden' } };
  const events = ui.projectEvents(data);
  assert.deepEqual(plain(events.map(x => x.label)), ['Project backup saved', 'Workflow · lead']);
  const exported = ui.projectExport(data);
  assert.doesNotMatch(exported, /hidden/);
  assert.equal(JSON.parse(exported).project.studio.notes, 'ok');
});
