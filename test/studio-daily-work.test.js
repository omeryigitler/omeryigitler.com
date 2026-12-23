const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = ['search', 'collection-ui', 'project-roadmap', 'projects', 'project-onboarding',
    'project-settlement', 'project-maintenance', 'project-support', 'project-modal']
    .map(name => fs.readFileSync(path.join(__dirname, '../src/admin', name + '.js'), 'utf8')).join('\n');
const calls = [];
const { projectDailyWork, projectNextAction, dailyWorkView, openProjectNextAction } = vm.runInNewContext(
    source + '\n;({projectDailyWork, projectNextAction, dailyWorkView, openProjectNextAction})',
    { window: {}, activeTab: 'projects', openProjectModal: async (...args) => calls.push(args) });
// project-modal defines the actual opener; test the existing dispatcher separately.
const dispatch = vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/admin/projects.js'), 'utf8') +
    '\n;openProjectNextAction', { openProjectModal: async (...args) => calls.push(args) });
const now = new Date(2026, 11, 23, 23, 59);
const account = { owner: 'client', managementOwner: 'studio', renewalOwner: 'studio', deliveryStatus: 'handed-over' };
const ticket = { title: 'Synthetic issue', status: 'open', priority: 'normal', category: 'bug', responsible: 'studio', assignee: 'QA', followUpOn: '2026-12-23' };
const handover = { access: true, billing: true, delivery: true, signoff: true };
const payment = { currency: 'EUR', total: 10000, received: 0, deposit: 0, signedOn: '', dueOn: '2026-12-22' };
const plain = value => JSON.parse(JSON.stringify(value));

test('each real record contributes once and daily work uses existing Next action priority', () => {
    const data = { name: 'Alpha', settlement: payment, roadmap: { p_init: { review: { status: 'pending' } },
        p_design: { review: { status: 'revision' } }, p_dev: { review: { status: 'revising' } } },
        studio: { handover: { ...handover, billing: false }, accounts: {
            domain: { ...account, renewal: '2026-12-23' }, github: { ...account, renewal: '2026-12-22' },
            vercel: { ...account, renewal: '2027-01-03' }, netlify: { owner: 'not-applicable', renewal: '2026-12-22' } },
            maintenance: { state: 'recorded', endsOn: '2026-12-22', responsibleParty: 'studio',
                supportStatus: 'open', supportDueOn: '2026-12-21' } },
        supportRequests: { a: ticket, b: { ...ticket, priority: 'urgent', followUpOn: '' },
            c: { ...ticket, status: 'resolved' } } };
    const before = plain(data);
    const items = dailyWorkView(projectDailyWork('alpha', data, now)).items;
    assert.equal(items.length, 12);
    assert.equal(new Set(items.map(item => item.id)).size, items.length);
    assert.deepEqual(Array.from(items, item => item.type),
        ['payment', 'renewal', 'renewal', 'support', 'support', 'support', 'revision', 'revision', 'approval', 'handover', 'maintenance', 'renewal']);
    assert.equal(items[0].label, projectNextAction(data, now).label);
    assert.equal(items[1].reason, 'GitHub renewal · 1d past');
    assert.equal(items[3].section, 'maintenance');
    assert.equal(items[4].requestId, 'a');
    assert.equal(items[5].requestId, 'b');
    assert.deepEqual(data, before);
});

test('date, scope, type and responsibility filters compose without mixing projects or ids', () => {
    const alpha = { name: 'Alpha', status: 'active', studio: { handover }, supportRequests: { same: ticket } };
    const beta = { name: 'Beta', status: 'completed', studio: { handover }, supportRequests: {
        same: { ...ticket, responsible: 'client', assignee: 'Client contact', followUpOn: '2026-12-22' },
        next: { ...ticket, followUpOn: '2027-01-30' }, undated: { ...ticket, followUpOn: '' } } };
    const tasks = [...projectDailyWork('A', alpha, now), ...projectDailyWork('B', beta, now)];
    assert.equal(new Set(tasks.map(item => item.id)).size, 4);
    assert.deepEqual(plain(dailyWorkView(tasks).counts), { all: 4, today: 1, overdue: 1, upcoming: 1, undated: 1 });
    const filtered = dailyWorkView(tasks, { scope: 'archived', type: 'support', responsible: 'party:Studio', date: 'upcoming' });
    assert.equal(filtered.items.length, 1);
    assert.equal(filtered.items[0].projectId, 'B');
    assert.equal(filtered.items[0].requestId, 'next');
    assert.equal(dailyWorkView(tasks, { responsible: 'assignee:QA', scope: 'open' }).items.length, 1);
    assert.equal(dailyWorkView(tasks, { scope: 'open', date: 'overdue' }).items.length, 0);
});

test('distant deadlines are visible but rank after existing actions; no fictional maintenance or blocked handover tasks', () => {
    const data = { settlement: { ...payment, dueOn: '2027-05-01' }, roadmap: { p_qa: { review: { status: 'pending' } } },
        studio: { handover, accounts: { domain: { ...account, renewal: '2027-04-04' }, github: { ...account, renewal: '2026-02-31' } },
            maintenance: { state: 'recorded', endsOn: '2027-04-10', responsibleParty: 'client' } } };
    const items = dailyWorkView(projectDailyWork('p', data, now)).items;
    assert.deepEqual(Array.from(items, item => item.type), ['approval', 'renewal', 'maintenance', 'payment']);
    assert.equal(items[0].label, projectNextAction(data, now).label);
    assert.ok(items.slice(1).every(item => item.rank > items[0].rank));
    assert.equal(projectDailyWork('p', { studio: { maintenance: { state: 'draft' } } }, now).length, 0);
    const invalid = projectDailyWork('p', { studio: { maintenance: { state: 'recorded', startsOn: '2027-02-01', endsOn: '2026-01-01' } } }, now);
    assert.equal(invalid[0].days, null);
    assert.equal(invalid[0].label, 'Check maintenance record');
});

test('separate infrastructure obligations and one maintenance record with multiple warnings', () => {
    const tasks = projectDailyWork('p', { studio: { accounts: { domain: { renewal: '2026-12-23', deliveryStatus: 'ready' } },
        maintenance: { state: 'recorded', endsOn: '2026-12-23' } } }, now);
    assert.deepEqual(Array.from(tasks, item => item.type), ['renewal', 'ownership', 'handover', 'maintenance']);
    assert.equal(tasks[3].responsible, 'Unassigned');
    assert.match(tasks[3].reason, /responsible party unclear/);
});

test('task dispatch preserves exact project and support request route', async () => {
    await dispatch({ dataset: { id: 'B', nextTab: 'studio', nextSection: 'support', nextRequest: 'same' } });
    await dispatch({ dataset: { id: 'A', nextTab: 'studio', nextSection: 'maintenance' } });
    await dispatch({ dataset: { id: 'A', nextTab: 'roadmap' } });
    assert.deepEqual(calls, [['B', null, 'studio', 'support', 'same'], ['A', null, 'studio', 'maintenance'], ['A', null, 'roadmap']]);
});

test('review and handover links identify the exact phase or outstanding checkbox', async () => {
    const work = projectDailyWork('project-a', { studio: { handover: { ...handover, billing: false } },
        roadmap: { p_design: { review: { status: 'pending' } }, p_qa: { review: { status: 'revision' } } } }, now);
    const start = calls.length;
    for (const item of work)
        await dispatch({ dataset: { id: item.projectId, nextTab: item.tab, nextSection: item.section, nextRecord: item.record } });
    assert.deepEqual(calls.slice(start), [
        ['project-a', null, 'roadmap', 'review', 'p_design'],
        ['project-a', null, 'roadmap', 'review', 'p_qa'],
        ['project-a', null, 'studio', 'handover', 'billing']
    ]);
});
