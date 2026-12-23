const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = ['search', 'collection-ui', 'project-roadmap', 'projects', 'project-onboarding',
    'project-settlement', 'project-maintenance', 'project-support', 'project-modal']
    .map(name => fs.readFileSync(path.join(__dirname, '../src/admin', name + '.js'), 'utf8')).join('\n');
function app(context = {}) {
    return vm.runInNewContext(source + '\n;({changeSupportRequests, normalizeSupportInput, projectSupportFollowUp, projectFollowUp, projectNextAction, saveProjectSupportRequest, renderStudioSupport, renderStudioAccounts, renderStudioMaintenance, loadProjects, filterProjects, openProjectModal, openProjectNextAction, saveProject, generateProjectPDF, setProject(data, id) { currentProjectData = data; editingProjectId = id; projectModalVersion++; }})', {
        window: {}, activeTab: 'projects', editingProjectId: null, pricingContextProjectId: null, projectsUnsubscribe: null, ...context
    });
}
const plain = value => JSON.parse(JSON.stringify(value));
const now = new Date(2026, 11, 22, 23, 45);
const at = '2026-12-22T10:00:00.000Z';
const base = { title: 'Synthetic issue', category: 'bug', priority: 'normal', responsible: 'studio', assignee: 'QA',
    followUpOn: '2026-12-22', status: 'open', description: 'Synthetic description', nextAction: 'Investigate', resolutionNote: '' };
const handover = { access: true, billing: true, delivery: true, signoff: true };

test('multiple requests have stable ids, optimistic versions, and idempotent create/update retry', () => {
    const { changeSupportRequests } = app();
    let result = changeSupportRequests(undefined, 'ticket-a', 0, base, at);
    assert.equal(result.record.version, 1);
    assert.equal(result.record.history[0].type, 'created');
    assert.equal(result.record.history[0].at, at);
    assert.equal(changeSupportRequests(result.records, 'ticket-a', 0, base, at).changed, false);
    const original = plain(result.records);
    result = changeSupportRequests(result.records, 'ticket-b', 0, { ...base, title: 'Second request' }, at);
    assert.equal(Object.keys(result.records).length, 2);
    assert.deepEqual(plain(result.records['ticket-a']), original['ticket-a']);
    const first = changeSupportRequests(result.records, 'ticket-a', 1, { ...base, priority: 'high', status: 'in-progress' }, at);
    assert.equal(first.record.version, 2);
    assert.deepEqual(plain(first.record.history[1].changes.priority), { from: 'normal', to: 'high' });
    assert.equal(changeSupportRequests(first.records, 'ticket-a', 1, { ...base, priority: 'high', status: 'in-progress' }, at).changed, false);
    assert.throws(() => changeSupportRequests(first.records, 'ticket-a', 1, { ...base, status: 'waiting' }, at), /changed in another tab/);
    assert.throws(() => changeSupportRequests(first.records, 'missing', 1, base, at), /no longer exists/);
});

test('status transitions, resolution and reopening retain the chronological history', () => {
    const { changeSupportRequests } = app();
    let result = changeSupportRequests({}, 't', 0, base, at);
    const update = (patch, time) => { result = changeSupportRequests(result.records, 't', result.record.version, { ...base, ...patch }, time); };
    update({ status: 'waiting' }, '2026-12-22T11:00:00.000Z');
    assert.throws(() => update({ status: 'resolved' }, at), /resolution note/);
    update({ status: 'resolved', resolutionNote: 'Fixed synthetic issue' }, '2026-12-22T12:00:00.000Z');
    assert.equal(result.record.resolvedAt, '2026-12-22T12:00:00.000Z');
    assert.throws(() => update({ status: 'in-progress' }, at), /Reopen/);
    update({ status: 'open', resolutionNote: 'Fixed synthetic issue' }, '2026-12-22T13:00:00.000Z');
    assert.equal(result.record.resolvedAt, null);
    assert.equal(result.record.resolutionNote, '');
    assert.equal(result.record.history[2].changes.resolutionNote.to, 'Fixed synthetic issue');
    assert.deepEqual(Array.from(result.record.history, event => event.type), ['created', 'updated', 'resolved', 'reopened']);
    update({ status: 'resolved', resolutionNote: 'Second fix' }, '2026-12-22T14:00:00.000Z');
    assert.equal(result.record.resolvedAt, '2026-12-22T14:00:00.000Z');
});

test('invalid input, dates, status and malformed history never alter existing records', () => {
    const { changeSupportRequests } = app();
    for (const patch of [{ title: ' ' }, { title: 'x'.repeat(121) }, { category: 'invalid' }, { priority: 'invalid' },
        { responsible: 'invalid' }, { followUpOn: '2026-02-29' }, { followUpOn: '2026-2-2' },
        { status: 'waiting' }, { status: 'resolved', resolutionNote: 'Already fixed' }, { description: 'x'.repeat(501) }])
        assert.throws(() => changeSupportRequests({}, 't', 0, { ...base, ...patch }, at));
    assert.doesNotThrow(() => changeSupportRequests({}, 't', 0, { ...base, followUpOn: '' }, at));
    assert.doesNotThrow(() => changeSupportRequests({}, 't', 0, { ...base, followUpOn: '2024-02-29' }, at));
    assert.throws(() => changeSupportRequests({}, '__proto__', 0, base, at), /Invalid support/);
    const malformed = { t: { version: 1, history: 'not an array' } };
    assert.throws(() => changeSupportRequests(malformed, 't', 1, base, at), /history needs review/);
    assert.deepEqual(malformed, { t: { version: 1, history: 'not an array' } });
    assert.throws(() => changeSupportRequests({ legacy: { note: 'x'.repeat(120000) } }, 't', 0, base, at), /storage limit/);
});

test('queue counts each legacy item once, ignores resolved tasks and selects deterministically by date and priority', () => {
    const { projectSupportFollowUp, projectFollowUp, projectNextAction } = app();
    const data = { studio: { handover, maintenance: { supportStatus: 'waiting-studio', supportDueOn: '2026-12-21', supportRequest: 'private legacy' } },
        supportRequests: {
            a: { ...base, priority: 'low', followUpOn: '2026-12-20' },
            b: { ...base, title: 'private title', priority: 'high', followUpOn: '2026-12-21' },
            c: { ...base, priority: 'urgent', followUpOn: '2026-12-22' },
            d: { ...base, status: 'resolved', priority: 'urgent', followUpOn: '2026-12-01' }
        } };
    const f = projectFollowUp(data, now);
    assert.equal(f.support.openCount, 4);
    assert.equal(f.support.overdueCount, 3);
    assert.equal(f.queues.filter(x => x === 'support-open').length, 1);
    assert.equal(f.queues.filter(x => x === 'support-overdue').length, 1);
    assert.equal(projectNextAction(data, now).requestId, 'b');
    assert.equal(projectNextAction(data, now).section, 'support');
    assert.doesNotMatch(JSON.stringify(f.lines) + projectNextAction(data, now).reason, /private title|private legacy|Synthetic description/);
    delete data.supportRequests.b;
    assert.equal(projectSupportFollowUp(data, now).top.legacy, true);
    data.studio.maintenance.supportStatus = 'resolved';
    delete data.supportRequests.a;
    assert.equal(projectNextAction(data, now).requestId, 'c');
    data.supportRequests.c.followUpOn = '';
    assert.equal(projectNextAction(data, now).label, 'Review urgent support request');
});

test('payment and existing service renewals preserve priority, review and delivery remain ahead of ordinary tickets', () => {
    const { projectNextAction } = app();
    const data = { studio: { handover }, supportRequests: { t: { ...base, priority: 'urgent' } },
        settlement: { currency: 'EUR', total: 10000, received: 0, deposit: 0, signedOn: '', dueOn: '2026-12-22' } };
    assert.equal(projectNextAction(data, now).tab, 'financials');
    delete data.settlement;
    data.studio.accounts = { domain: { owner: 'client', managementOwner: 'studio', renewalOwner: 'studio', renewal: '2026-12-22' } };
    assert.equal(projectNextAction(data, now).label, 'Review service renewal due today');
    delete data.studio.accounts;
    data.supportRequests.t = { ...base, priority: 'normal', followUpOn: '2026-12-23' };
    data.roadmap = { p_design: { review: { status: 'revision' } } };
    assert.equal(projectNextAction(data, now).tab, 'roadmap');
    delete data.roadmap;
    data.studio.handover = { access: true };
    assert.equal(projectNextAction(data, now).label, 'Complete handover checklist');
});

function fixture() {
    const rows = { alpha: { status: 'completed', studio: { handover, maintenance: { supportStatus: 'open', supportRequest: 'legacy' } }, settlement: { received: 123 } },
        beta: { status: 'active', studio: { handover } } };
    let allowed = true, writes = 0, loseResponse = false;
    const db = { collection(name) { assert.equal(name, 'projects'); return { doc(id) { return { id }; } }; },
        async runTransaction(work) {
            if (!allowed) throw Error('permission-denied');
            const result = await work({
                get: async ref => ({ exists: !!rows[ref.id], data: () => plain(rows[ref.id]) }),
                update(ref, patch) { assert.deepEqual(Object.keys(patch), ['supportRequests']); writes++; Object.assign(rows[ref.id], plain(patch)); }
            });
            if (loseResponse) { loseResponse = false; throw Error('connection lost'); }
            return result;
        } };
    return { rows, db, deny() { allowed = false; }, allow() { allowed = true; }, lose() { loseResponse = true; }, writes: () => writes };
}
test('transaction persists separate records, retries after a lost response, rejects denied writes and never changes other project data', async () => {
    const f = fixture();
    const { saveProjectSupportRequest } = app({ db: f.db });
    const before = plain(f.rows);
    f.lose();
    await assert.rejects(saveProjectSupportRequest('alpha', 'a', 0, base), /connection lost/);
    const retried = await saveProjectSupportRequest('alpha', 'a', 0, base);
    assert.equal(retried.changed, false);
    assert.equal(f.writes(), 1);
    await saveProjectSupportRequest('alpha', 'b', 0, { ...base, title: 'Second' });
    assert.equal(Object.keys(f.rows.alpha.supportRequests).length, 2);
    assert.deepEqual(f.rows.alpha.studio, before.alpha.studio);
    assert.deepEqual(f.rows.alpha.settlement, before.alpha.settlement);
    assert.deepEqual(f.rows.beta, before.beta);
    f.deny();
    await assert.rejects(saveProjectSupportRequest('beta', 'a', 0, base), /permission-denied/);
    assert.deepEqual(f.rows.beta, before.beta);
    f.allow();
    await assert.rejects(saveProjectSupportRequest('missing', 'a', 0, base), /Project not found/);
    await assert.rejects(saveProjectSupportRequest('alpha/beta', 'a', 0, base), /saved project/);
});

function dom() {
    const roots = [];
    function element(tag = 'div') {
        return { tag, children: [], value: '', dataset: {}, classList: { add() {}, remove() {} },
            append(...nodes) { for (const node of nodes) { if (typeof node === 'object') { node.parentElement = this; this.children.push(node); } } },
            after(node) { roots.push(node); }, before(node) { this.bar = node; roots.push(node); }, replaceChildren() { this.children = []; },
            querySelectorAll() { return this.children; }, querySelector(tag) { return this.children.find(child => child.tag === tag); },
            remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(x => x !== this); },
            scrollIntoView() { this.scrolled = true; }, reset() {}, setAttribute(name, value) { this[name] = value; }, addEventListener() {},
            focus() { this.focused = true; }, closest(tag) { return this.tag === tag ? this : this.parentElement?.closest(tag); } };
    }
    const add = id => { const node = element(); node.id = id; roots.push(node); return node; };
    const brief = element('textarea'); brief.id = 'studio-brief';
    const form = element(); form.id = 'project-form'; form.append(brief); roots.push(form);
    for (const id of ['project-modal', 'tab-studio', 'tab-btn-studio', 'projects-grid', 'filter-active', 'filter-completed', 'filter-all-projects',
        'tab-overview', 'tab-btn-overview', 'roadmap-container', 'finance-breakdown-list', 'finance-total-display',
        'finance-currency', 'p-source', 'p-header-id', 'p-header-date', 'p-modal-title', 'p-client', 'p-email', 'p-name',
        'p-requests', 'p-delete-btn', 'p-tech-specs', 'btn-doc-quote', 'btn-doc-contract'])
        add(id);
    const walk = node => [node, ...node.children.flatMap(walk)];
    const all = () => roots.flatMap(walk);
    const status = { value: 'active' };
    return { status, all, body: { style: {} }, createElement: element, querySelectorAll() { return []; },
        getElementById(id) { return all().find(node => node.id === id) || (id === 'p-status' ? status : id.startsWith('p-') ? { value: '' } : null); } };
}
test('actual support controls create, reopen, resolve and reopen again; legacy stays in place and denied writes stay unsaved', async () => {
    const f = fixture();
    const document = dom();
    let nextId = 0;
    const workspace = app({ document, db: f.db, crypto: { randomUUID: () => 'request-' + ++nextId }, systemConfirm: async () => true });
    const reopen = (id, selected = '') => {
        const data = plain(f.rows[id]); workspace.setProject(data, id);
        workspace.renderStudioAccounts(data.studio.accounts); workspace.renderStudioMaintenance(data.studio.maintenance);
        workspace.renderStudioSupport(id, data, selected);
    };
    const click = async label => {
        const button = document.all().find(node => node.tag === 'button' && node.textContent === label);
        assert.ok(button, label); await button.onclick();
    };
    const field = key => document.getElementById('support-field-' + key);
    reopen('alpha');
    assert.ok(document.all().some(node => node.textContent === 'Existing maintenance follow-up (legacy)'));
    assert.equal(f.rows.alpha.supportRequests, undefined);
    await click('New support request');
    field('title').value = 'First request'; field('followUpOn').value = '2026-12-22';
    await click('Save request');
    assert.equal(f.rows.alpha.supportRequests['request-1'].title, 'First request');
    assert.ok(document.all().some(node => node.textContent === 'Request history'));
    await click('New support request'); field('title').value = 'Second request';
    await click('Save request');
    assert.equal(Object.keys(f.rows.alpha.supportRequests).length, 2);
    reopen('alpha', 'request-1');
    assert.equal(field('title').value, 'First request');
    field('status').value = 'resolved'; field('status').onchange();
    assert.equal(field('resolutionNote').disabled, false);
    await click('Save request');
    assert.equal(f.rows.alpha.supportRequests['request-1'].status, 'open'); // missing note
    field('resolutionNote').value = 'Synthetic fix'; await click('Save request');
    assert.equal(f.rows.alpha.supportRequests['request-1'].status, 'resolved');
    field('status').value = 'open'; field('status').onchange(); await click('Save request');
    assert.equal(f.rows.alpha.supportRequests['request-1'].status, 'open');
    assert.equal(f.rows.alpha.supportRequests['request-1'].history.length, 3);
    reopen('beta');
    assert.equal(field('title'), null);
    await click('New support request'); field('title').value = 'Denied request';
    f.deny(); await click('Save request');
    assert.equal(f.rows.beta.supportRequests, undefined);
    assert.ok(document.all().some(node => /Save not confirmed/.test(node.textContent || '')));
    assert.equal(f.rows.alpha.studio.maintenance.supportRequest, 'legacy');
});

test('open and overdue filters include archived projects through All projects and route to the exact ticket', async () => {
    const document = dom();
    let push, subscriptions = 0;
    const workspace = app({ document, setTimeout() {}, clearTimeout() {}, db: { collection: () => ({
        onSnapshot(fn) { subscriptions++; push = fn; return () => {}; }
    }) } });
    workspace.loadProjects();
    const rows = [
        { name: 'Active no support', status: 'active' },
        { name: 'Open future project', status: 'active', supportRequests: { t: { ...base, followUpOn: '2999-01-01' } } },
        { name: 'Archived overdue project', status: 'completed', studio: { handover },
            supportRequests: { 'ticket-b': { ...base, priority: 'high', followUpOn: '2000-01-01' } } }
    ];
    push(rows.map((row, id) => ({ id: String(id), data: () => row })));
    workspace.filterProjects('all');
    const bar = document.getElementById('project-queues'), grid = document.getElementById('projects-grid');
    bar.onclick({ target: { dataset: { queue: 'support-overdue' } } });
    assert.match(grid.innerHTML, /Archived overdue project/);
    assert.doesNotMatch(grid.innerHTML, /Active no support|Open future project/);
    assert.match(grid.innerHTML, /data-next-section="support" data-next-request="ticket-b"/);
    bar.onclick({ target: { dataset: { queue: 'support-open' } } });
    assert.match(grid.innerHTML, /Archived overdue project/);
    assert.match(grid.innerHTML, /Open future project/);
    assert.ok(grid.innerHTML.indexOf('Archived overdue project') < grid.innerHTML.indexOf('Open future project'));
    assert.equal(subscriptions, 1);
    const calls = [];
    const dispatcher = vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/admin/projects.js'), 'utf8') +
        '\n;openProjectNextAction', { openProjectModal: async (...args) => calls.push(args) });
    await dispatcher({ dataset: { id: 'alpha', nextTab: 'studio', nextSection: 'support', nextRequest: 'ticket-b' } });
    assert.deepEqual(calls, [['alpha', null, 'studio', 'support', 'ticket-b']]);
});

test('support requests are excluded from customer PDF payloads and regular Studio saves cannot overwrite them', async () => {
    const document = dom(), jobs = [], patches = [];
    const data = { breakdown: { finalTotal: 100 }, studio: {}, supportRequests: { a: { ...base, title: 'private work' } } };
    const workspace = app({ document, enqueuePdfJob: job => jobs.push(job), systemAlert() {},
        firebase: { firestore: { FieldValue: { serverTimestamp: () => 1 } } },
        db: { collection: () => ({ doc: id => ({ id }) }), runTransaction: work => work({
            get: ref => ({ exists: ref.id === 'alpha', data: () => plain(data) }),
            update: (ref, patch) => { assert.equal(ref.id, 'alpha'); patches.push(patch); }
        }) } });
    workspace.setProject(data, 'alpha');
    workspace.generateProjectPDF('contract');
    assert.ok(!Object.hasOwn(jobs[0].request, 'supportRequests'));
    await workspace.saveProject();
    assert.equal(patches.length, 1);
    assert.ok(!Object.hasOwn(patches[0], 'supportRequests'));
});

test('actual modal card opens the selected support editor and stale project response cannot replace it', async () => {
    const document = dom();
    let releaseSlow;
    const errors = [];
    const rows = {
        alpha: { name: 'Alpha', status: 'active', supportRequests: { a: { ...base, title: 'Alpha title' } } },
        beta: { name: 'Beta', status: 'active', supportRequests: { b: { ...base, title: 'Beta title' } } }
    };
    const snapshot = id => ({ exists: true, data: () => plain(rows[id]) });
    const workspace = app({ document, btoa, lucide: { createIcons() {} }, setWorkflowUI() {},
        console: { error(...args) { errors.push(args); } },
        db: { collection: () => ({ doc: id => ({ get: () => id === 'alpha' ? new Promise(resolve => {
            releaseSlow = () => resolve(snapshot(id));
        }) : Promise.resolve(snapshot(id)) }) }) } });
    const stale = workspace.openProjectModal('alpha', null, 'studio', 'support', 'a');
    await workspace.openProjectNextAction({ dataset: { id: 'beta', nextTab: 'studio', nextSection: 'support', nextRequest: 'b' } });
    const panel = document.getElementById('studio-support');
    assert.equal(panel.open, true); assert.equal(panel.scrolled, true);
    assert.equal(document.getElementById('support-field-title').value, 'Beta title');
    releaseSlow(); await stale;
    assert.equal(document.getElementById('support-field-title').value, 'Beta title');
    assert.deepEqual(errors, []);
});

test('switching support editors asks before discarding unsaved input', async () => {
    const f = fixture(), document = dom();
    let confirmed = 0, allowDiscard = false, nextId = 0;
    const workspace = app({ document, db: f.db, crypto: { randomUUID: () => 'draft-' + ++nextId },
        systemConfirm: async () => { confirmed++; return allowDiscard; } });
    const data = plain(f.rows.alpha);
    workspace.setProject(data, 'alpha'); workspace.renderStudioAccounts(); workspace.renderStudioMaintenance();
    workspace.renderStudioSupport('alpha', data);
    const newRequest = document.all().find(node => node.tag === 'button' && node.textContent === 'New support request');
    await newRequest.onclick();
    document.getElementById('support-field-title').value = 'Unsaved request';
    await newRequest.onclick();
    assert.equal(confirmed, 1);
    assert.equal(document.getElementById('support-field-title').value, 'Unsaved request');
    allowDiscard = true; await newRequest.onclick();
    assert.equal(document.getElementById('support-field-title').value, '');
    assert.equal(f.writes(), 0);
});

test('general save never discards an unsaved request or submits a parallel project write', async () => {
    const f = fixture(), document = dom(), alerts = [];
    let release;
    const transaction = f.db.runTransaction;
    f.db.runTransaction = async work => {
        await new Promise(resolve => { release = resolve; });
        return transaction(work);
    };
    const data = plain(f.rows.alpha);
    const workspace = app({ document, db: f.db, crypto: { randomUUID: () => 'draft' },
        systemAlert: title => alerts.push(title), systemConfirm: async () => true });
    workspace.setProject(data, 'alpha');
    workspace.renderStudioAccounts();
    workspace.renderStudioMaintenance();
    workspace.renderStudioSupport('alpha', data);
    const click = label => document.all().find(el => el.tag === 'button' && el.textContent === label).onclick();
    await click('New support request');
    const title = document.getElementById('support-field-title');
    title.value = 'Draft';
    await workspace.saveProject();
    assert.deepEqual(alerts, ['SAVE REQUEST FIRST']);
    assert.equal(title.value, 'Draft');
    assert.equal(f.writes(), 0);
    const saving = click('Save request');
    await workspace.saveProject();
    assert.equal(title.disabled, true);
    assert.equal(f.writes(), 0);
    release();
    await saving;
    assert.equal(f.writes(), 1);
    assert.equal(f.rows.alpha.supportRequests.draft.title, 'Draft');
    document.getElementById('support-field-title').value = 'Revised';
    await click('Discard edits');
    assert.equal(document.getElementById('support-field-title').value, 'Draft');
    assert.equal(f.writes(), 1);
});
