const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = ['search', 'collection-ui', 'project-roadmap', 'projects', 'project-onboarding',
    'project-settlement', 'project-maintenance', 'project-support', 'project-modal']
    .map(name => fs.readFileSync(path.join(__dirname, '../src/admin', name + '.js'), 'utf8')).join('\n');
function app(context = {}) {
    return vm.runInNewContext(source + '\n;({maintenanceFollowUp, renderStudioMaintenance, readStudioMaintenance, projectFollowUp, projectNextAction, openProjectNextAction, openProjectModal, loadProjects, filterProjects, renderStudioAccounts, saveProject, generateProjectPDF, setProject(data, id) { currentProjectData = data; editingProjectId = id; projectModalVersion++; }})', {
        window: {}, activeTab: 'projects', editingProjectId: null, pricingContextProjectId: null, projectsUnsubscribe: null, ...context
    });
}
const now = new Date(2026, 2, 20, 23, 45);
const plain = value => JSON.parse(JSON.stringify(value));
const recorded = { state: 'recorded', responsibleParty: 'studio' };
const project = maintenance => ({ studio: { maintenance } });

test('an estimate, draft, or absence is never treated as an agreed maintenance arrangement', () => {
    const { maintenanceFollowUp, projectFollowUp, projectNextAction } = app();
    for (const record of [undefined, {}, { state: 'none' }, { state: 'draft', endsOn: '2026-03-19', feeMinor: 12500 }]) {
        assert.equal(maintenanceFollowUp(record, now).state, 'none');
        const data = { ...project(record), maintenanceLevel: 'PRO' };
        assert.ok(projectFollowUp(data, now).queues.includes('maintenance-none'));
        assert.equal(projectNextAction(data, now), null);
    }
    assert.equal(maintenanceFollowUp(recorded, now).state, 'active');
    assert.match(maintenanceFollowUp(recorded, now).label, /no end date recorded/);
});

test('recorded dates are inclusive, optional and compared by local calendar day at all boundaries', () => {
    const { maintenanceFollowUp, projectFollowUp, projectNextAction } = app();
    const cases = [
        [{ ...recorded, startsOn: '2026-03-20' }, 'active'],
        [{ ...recorded, startsOn: '2026-03-21' }, 'scheduled'],
        [{ ...recorded, endsOn: '2026-03-19' }, 'expired'],
        [{ ...recorded, endsOn: '2026-03-20' }, 'ending'],
        [{ ...recorded, endsOn: '2026-04-19' }, 'ending'],
        [{ ...recorded, endsOn: '2026-04-20' }, 'active'],
        [{ ...recorded, endsOn: '2026-02-29' }, 'review'],
        [{ ...recorded, startsOn: '2026-04-01', endsOn: '2026-03-20' }, 'review']
    ];
    for (const [record, expected] of cases) {
        assert.equal(maintenanceFollowUp(record, now).state, expected);
        const queues = projectFollowUp(project(record), now).queues.filter(x => x.startsWith('maintenance-'));
        assert.deepEqual(Array.from(queues), ['maintenance-' + expected]);
    }
    assert.match(projectNextAction(project({ ...recorded, endsOn: '2026-03-20' }), now).reason, /ends today/);
    assert.equal(projectNextAction(project({ ...recorded, endsOn: '2026-03-19' }), now).label, 'Review expired maintenance');
    assert.equal(projectNextAction(project({ state: 'recorded' }), now).label, 'Clarify maintenance responsibility');
});

test('support follow-up is independent of recorded agreements and exposes no private notes on cards', async () => {
    const calls = [];
    const { projectFollowUp, projectNextAction } = app();
    for (const status of ['open', 'in-progress', 'waiting-client', 'waiting-studio']) {
        const data = project({ supportStatus: status, supportDueOn: '2026-03-19', supportRequest: 'private request', supportNextAction: 'private step' });
        const followUp = projectFollowUp(data, now);
        assert.ok(followUp.queues.includes('maintenance-none') && followUp.queues.includes('support-open'));
        assert.doesNotMatch(JSON.stringify(followUp.lines), /private request|private step/);
        assert.equal(projectNextAction(data, now).label, 'Review overdue support follow-up');
        assert.equal(projectNextAction(data, now).section, 'maintenance');
        assert.equal(projectNextAction(data, now).tab, 'studio');
    }
    const due = project({ ...recorded, supportStatus: 'open', supportDueOn: '2026-03-20' });
    assert.equal(projectNextAction(due, now).label, 'Review support follow-up due today');
    due.studio.maintenance.supportDueOn = '2026-03-21';
    assert.equal(projectNextAction(due, now).label, 'Review open support request');
    due.studio.maintenance.supportStatus = 'resolved';
    assert.equal(projectNextAction(due, now), null);
    assert.ok(!projectFollowUp(due, now).queues.includes('support-open'));

    // Test the card dispatcher in isolation so it never opens a real data source.
    const projectsSource = fs.readFileSync(path.join(__dirname, '../src/admin/projects.js'), 'utf8');
    const cardOpen = vm.runInNewContext(projectsSource + '\n;openProjectNextAction', { openProjectModal: async (...args) => calls.push(args) });
    await cardOpen({ dataset: { id: 'alpha', nextTab: 'studio', nextSection: 'maintenance' } });
    assert.deepEqual(calls, [['alpha', null, 'studio', 'maintenance']]);
});

test('existing payment and infrastructure urgency remain ahead of new support reminders', () => {
    const { projectNextAction } = app();
    const data = project({ ...recorded, endsOn: '2026-03-19', supportStatus: 'open', supportDueOn: '2026-03-19' });
    data.settlement = { currency: 'EUR', total: 10000, deposit: 0, received: 0, dueOn: '2026-03-20', signedOn: '' };
    assert.equal(projectNextAction(data, now).tab, 'financials');
    delete data.settlement;
    data.studio.accounts = { domain: { owner: 'client', managementOwner: 'studio', renewalOwner: 'studio', renewal: '2026-03-20' } };
    assert.equal(projectNextAction(data, now).label, 'Review service renewal due today');
    delete data.studio.accounts;
    assert.equal(projectNextAction(data, now).label, 'Review overdue support follow-up');
});

function dom() {
    const roots = [];
    function element(tag = 'div') {
        return { tag, children: [], value: '', dataset: {}, classList: { add() {}, remove() {} },
            append(...nodes) { for (const node of nodes) { if (typeof node === 'object') { node.parentElement = this; this.children.push(node); } } },
            after(node) { roots.push(node); }, before(node) { this.bar = node; roots.push(node); }, replaceChildren() { this.children = []; },
            querySelectorAll() { return this.children; }, querySelector(tag) { return this.children.find(child => child.tag === tag); },
            remove() {
                if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this);
                const index = roots.indexOf(this); if (index >= 0) roots.splice(index, 1);
            }, scrollIntoView() { this.scrolled = true; }, reset() {},
            setAttribute(name, value) { this[name] = value; }, addEventListener() {},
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
    const find = (node, id) => node.id === id ? node : node.children.map(child => find(child, id)).find(Boolean);
    const status = { value: 'active' };
    return { status, body: { style: {} }, createElement: element, querySelectorAll() { return []; },
        getElementById(id) { return roots.map(root => find(root, id)).find(Boolean) ||
            (id === 'p-status' ? status : id.startsWith('p-') ? { value: '' } : null); } };
}

test('Projects filters can include archived maintenance and compose with open support', () => {
    let push, subscriptions = 0;
    const document = dom();
    const workspace = app({ document, setTimeout() {}, clearTimeout() {},
        db: { collection: () => ({ onSnapshot(fn) { subscriptions++; push = fn; return () => {}; } }) } });
    workspace.loadProjects();
    const rows = [
        { name: 'Ongoing work', status: 'active', maintenanceLevel: 'PRO' },
        { name: 'Archived maintenance project', status: 'completed', studio: {
            handover: { access: true, billing: true, delivery: true, signoff: true },
            maintenance: { ...recorded, endsOn: '2999-01-01', supportStatus: 'waiting-studio' } } }
    ];
    push(rows.map((row, id) => ({ id, data: () => row })));
    const grid = document.getElementById('projects-grid');
    const bar = document.getElementById('project-queues');
    assert.match(grid.innerHTML, /Ongoing work/);
    assert.doesNotMatch(grid.innerHTML, /Archived maintenance project/);
    workspace.filterProjects('all');
    bar.onclick({ target: { dataset: { queue: 'maintenance-active' } } });
    assert.match(grid.innerHTML, /Archived maintenance project/);
    assert.doesNotMatch(grid.innerHTML, /Ongoing work/);
    bar.onclick({ target: { dataset: { queue: 'support-open' } } });
    assert.match(grid.innerHTML, /Archived maintenance project/);
    assert.match(grid.innerHTML, /data-next-section="maintenance"/);
    assert.equal(subscriptions, 1);
});

test('the form preserves scope, responsibilities, exact fees and support state on reopening', () => {
    const document = dom();
    const { renderStudioAccounts, renderStudioMaintenance, readStudioMaintenance } = app({ document });
    renderStudioAccounts();
    renderStudioMaintenance();
    assert.equal(readStudioMaintenance(), undefined);
    const fields = { state: 'recorded', period: 'annual', start: '2026-03-20', end: '2027-03-20',
        responsible: 'shared', channel: 'portal', fee: '99,90', currency: 'EUR', included: 'Backups and updates',
        excluded: 'New pages', 'support-status': 'open', 'support-due': '2026-03-21',
        'support-request': 'Investigate synthetic issue', 'support-next': 'Review logs' };
    const set = (key, value) => document.getElementById('maintenance-' + key).value = value;
    for (const [key, value] of Object.entries(fields)) set(key, value);
    const saved = plain(readStudioMaintenance({ legacy: 'preserve' }));
    assert.deepEqual(saved, { legacy: 'preserve', state: 'recorded', startsOn: '2026-03-20', endsOn: '2027-03-20',
        renewalPeriod: 'annual', responsibleParty: 'shared', channel: 'portal', feeMinor: 9990, currency: 'EUR',
        included: 'Backups and updates', excluded: 'New pages', supportStatus: 'open', supportDueOn: '2026-03-21',
        supportRequest: 'Investigate synthetic issue', supportNextAction: 'Review logs' });
    renderStudioMaintenance(saved);
    assert.equal(document.getElementById('maintenance-fee').value, '99.90');
    assert.deepEqual(plain(readStudioMaintenance(saved)), saved);
    renderStudioMaintenance();
    assert.equal(document.getElementById('maintenance-support-request').value, '');
    assert.equal(document.getElementById('maintenance-fee').value, '');
    assert.equal(readStudioMaintenance(), undefined);
});

test('maintenance rejects invalid calendar dates, reversed terms, invalid fees, missing currencies and ambiguous follow-up', () => {
    const document = dom();
    const { renderStudioAccounts, renderStudioMaintenance, readStudioMaintenance } = app({ document });
    renderStudioAccounts();
    renderStudioMaintenance();
    const set = (key, value) => document.getElementById('maintenance-' + key).value = value;
    set('start', '2026-02-29');
    assert.throws(() => readStudioMaintenance(), /valid calendar date/);
    set('start', '2026-03-21'); set('end', '2026-03-20');
    assert.throws(() => readStudioMaintenance(), /End date cannot be before start date/);
    set('start', ''); set('end', '');
    for (const fee of ['-1', '1e3', '0.001', '1,000.00', 'Infinity']) {
        set('fee', fee);
        assert.throws(() => readStudioMaintenance(), /non-negative fee/);
    }
    set('fee', '0');
    assert.throws(() => readStudioMaintenance(), /Choose the fee currency/);
    set('currency', 'EUR');
    assert.equal(readStudioMaintenance().feeMinor, 0);
    set('fee', ''); set('currency', '');
    set('support-due', '2026-03-21');
    assert.throws(() => readStudioMaintenance(), /Choose a support request status/);
    set('support-status', 'open');
    set('included', 'x'.repeat(2001));
    assert.throws(() => readStudioMaintenance(), /2000 characters/);
    set('included', ''); set('support-due', '2026-02-30');
    assert.throws(() => readStudioMaintenance(), /valid calendar date/);
});

test('Save Changes handles archived and active records separately, rejects invalid/denied writes and keeps unrelated metadata', async () => {
    const document = dom();
    const alerts = [], writes = [];
    const rows = {
        alpha: { status: 'completed', maintenanceLevel: 'BASIC', budget: 1200, settlement: { currency: 'EUR', received: 5000 },
            studio: { accounts: { github: { owner: 'client', reference: 'alpha/repo' } }, handover: { access: true }, legacy: 'keep' } },
        beta: { status: 'active', studio: { accounts: { github: { owner: 'studio', reference: 'beta/repo' } } } }
    };
    const betaBefore = plain(rows.beta);
    let allowed = true;
    const write = (id, patch) => {
        if (!allowed) throw new Error('permission-denied');
        writes.push(id);
        assert.ok(!Object.hasOwn(patch, 'settlement') && !Object.hasOwn(patch, 'maintenanceLevel') && !Object.hasOwn(patch, 'budget'));
        Object.assign(rows[id], plain(patch));
    };
    const workspace = app({
        document, systemAlert: title => alerts.push(title),
        firebase: { firestore: { FieldValue: { serverTimestamp: () => 1 } } },
        db: { collection(name) { assert.equal(name, 'projects'); return { doc(id) { return { id, update: async patch => write(id, patch) }; } }; },
            async runTransaction(work) { return work({ get: async ref => ({ exists: !!rows[ref.id], data: () => rows[ref.id] }), update: (ref, patch) => write(ref.id, patch) }); } }
    });
    const reopen = id => {
        const data = plain(rows[id]);
        document.status.value = data.status;
        workspace.setProject(data, id);
        workspace.renderStudioAccounts(data.studio.accounts);
        workspace.renderStudioMaintenance(data.studio.maintenance);
    };
    const set = (key, value) => document.getElementById('maintenance-' + key).value = value;
    reopen('alpha');
    set('state', 'recorded'); set('period', 'monthly'); set('responsible', 'studio'); set('fee', '12.50'); set('currency', 'USD');
    set('support-status', 'open'); set('support-next', 'Check synthetic request');
    await workspace.saveProject();
    assert.deepEqual(writes, ['alpha']);
    assert.deepEqual(rows.beta, betaBefore);
    assert.equal(rows.alpha.studio.maintenance.feeMinor, 1250);
    assert.deepEqual(rows.alpha.settlement, { currency: 'EUR', received: 5000 });
    assert.equal(rows.alpha.maintenanceLevel, 'BASIC');
    assert.equal(rows.alpha.budget, 1200);
    assert.equal(rows.alpha.studio.accounts.github.reference, 'alpha/repo');
    assert.deepEqual(rows.alpha.studio.handover, { access: true });
    assert.equal(rows.alpha.studio.legacy, 'keep');
    reopen('alpha');
    assert.equal(document.getElementById('maintenance-fee').value, '12.50');
    assert.equal(document.getElementById('maintenance-support-next').value, 'Check synthetic request');
    reopen('beta');
    assert.equal(document.getElementById('maintenance-fee').value, '');
    assert.equal(document.getElementById('maintenance-support-next').value, '');
    set('state', 'recorded'); set('fee', '5'); // invalid: no currency
    await workspace.saveProject();
    assert.deepEqual(writes, ['alpha']);
    assert.equal(alerts.at(-1), 'CHECK MAINTENANCE');
    assert.equal(document.getElementById('studio-maintenance').open, true);
    assert.equal(document.getElementById('maintenance-currency').focused, true);
    set('currency', 'EUR');
    allowed = false;
    await workspace.saveProject();
    assert.equal(alerts.at(-1), 'SAVE NOT CONFIRMED');
    assert.deepEqual(rows.beta, betaBefore);
    assert.deepEqual(writes, ['alpha']);
});

test('internal maintenance data is excluded from project PDF requests', () => {
    const jobs = [];
    const workspace = app({ enqueuePdfJob: job => jobs.push(job), systemAlert() {} });
    workspace.setProject({ projectNumber: 'PR-X', breakdown: { finalTotal: 100 }, studio: {
        brief: 'public brief', accounts: { domain: { reference: 'internal-reference' } },
        maintenance: { state: 'recorded', supportRequest: 'internal request', feeMinor: 2000 }
    } }, 'alpha');
    workspace.generateProjectPDF('contract');
    assert.equal(jobs.length, 1);
    assert.deepEqual(plain(jobs[0].request.studio), { brief: 'public brief' });
});

test('opening a card jumps directly into maintenance; delayed reads cannot overwrite another project', async () => {
    const document = dom();
    const errors = [];
    let releaseSlow;
    const rows = {
        alpha: { name: 'Alpha', status: 'active', studio: { maintenance: { ...recorded, feeMinor: 1250, currency: 'EUR', supportStatus: 'open', supportRequest: 'Alpha request' } } },
        beta: { name: 'Beta', status: 'active', studio: { maintenance: { state: 'draft', supportStatus: 'resolved', supportRequest: 'Beta request' } } }
    };
    const snapshot = id => ({ exists: true, data: () => plain(rows[id]) });
    const workspace = app({ document, btoa, lucide: { createIcons() {} }, setWorkflowUI() {},
        console: { error(...args) { errors.push(args); } },
        db: { collection(name) {
            assert.equal(name, 'projects');
            return { doc(id) { return { get() {
                if (id === 'alpha') return new Promise(resolve => { releaseSlow = () => resolve(snapshot(id)); });
                return Promise.resolve(snapshot(id));
            } }; } };
        } } });
    const stale = workspace.openProjectModal('alpha', null, 'studio', 'maintenance');
    assert.equal(document.getElementById('maintenance-support-request').value, '');
    await workspace.openProjectNextAction({ dataset: { id: 'beta', nextTab: 'studio', nextSection: 'maintenance' } });
    const panel = document.getElementById('studio-maintenance');
    assert.equal(panel.open, true);
    assert.equal(panel.scrolled, true);
    assert.equal(panel.querySelector('summary').focused, true);
    assert.equal(document.getElementById('maintenance-support-request').value, 'Beta request');
    releaseSlow();
    await stale;
    assert.equal(document.getElementById('maintenance-support-request').value, 'Beta request');
    assert.equal(document.getElementById('maintenance-fee').value, '');
    assert.deepEqual(errors, []);
});
