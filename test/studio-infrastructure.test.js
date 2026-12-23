const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = ['project-roadmap', 'projects', 'project-onboarding', 'project-maintenance', 'project-support', 'project-modal']
    .map(name => fs.readFileSync(path.join(__dirname, '../src/admin', name + '.js'), 'utf8')).join('\n');
function app(context = {}) {
    return vm.runInNewContext(source + '\n;({studioAccountFollowUp, studioCalendarDay, studioFeeMinor, studioPublicReference, projectFollowUp, projectNextAction, renderStudioAccounts, readStudioAccounts, saveProject, setProject(data, id) { currentProjectData = data; editingProjectId = id; }})', {
        window: {}, editingProjectId: null, pricingContextProjectId: null, ...context
    });
}
const now = new Date(2026, 11, 22, 23, 45);
const plain = value => JSON.parse(JSON.stringify(value));
const assigned = { owner: 'client', managementOwner: 'studio', renewalOwner: 'shared' };

test('only configured services need responsibility review; unused and not applicable are ignored', () => {
    const { studioAccountFollowUp, projectFollowUp, projectNextAction } = app();
    assert.deepEqual(plain(studioAccountFollowUp({}, now)), { responsibility: [], days: null, deliveryPending: false });
    assert.deepEqual(plain(studioAccountFollowUp({ owner: 'not-applicable', renewal: '2026-12-01' }, now)), { responsibility: [], days: null, deliveryPending: false });
    assert.deepEqual(plain(studioAccountFollowUp({ reference: 'public-project', owner: 'unknown' }, now).responsibility), ['ownership', 'management', 'renewal responsibility']);
    assert.equal(studioAccountFollowUp({ ...assigned, renewalOwner: 'not-applicable' }, now).responsibility.length, 0);
    const data = { studio: { accounts: { github: { reference: 'org/repo' } } } };
    const followUp = projectFollowUp(data, now);
    assert.ok(followUp.queues.includes('ownership'));
    assert.equal(projectNextAction(data, now, followUp).tab, 'studio');
    assert.match(projectNextAction(data, now, followUp).reason, /GitHub: ownership/);
});

test('calendar dates and 30-day renewals: expired, today, boundary, invalid and not applicable', () => {
    const { studioCalendarDay, projectNextAction, projectFollowUp } = app();
    assert.equal(studioCalendarDay('2026-02-30'), null);
    const project = renewal => ({ studio: { accounts: { domain: { ...assigned, renewal } } } });
    assert.equal(projectNextAction(project('2026-12-21'), now).label, 'Review overdue service renewal');
    assert.equal(projectNextAction(project('2026-12-22'), now).label, 'Review service renewal due today');
    assert.equal(projectNextAction(project('2027-01-21'), now).label, 'Review upcoming service renewal');
    assert.equal(projectNextAction(project('2027-01-22'), now), null);
    assert.equal(projectNextAction(project('2026-02-30'), now), null);
    const multiple = { studio: { accounts: { domain: { ...assigned, renewal: '2026-12-23' }, netlify: { ...assigned, renewal: '2026-12-20' } } } };
    const followUp = projectFollowUp(multiple, now);
    assert.equal(followUp.queues.filter(x => x === 'renewal').length, 1);
    assert.match(projectNextAction(multiple, now, followUp).reason, /Netlify renewal · 2d past/);
});

test('service handover is independent from the project checklist and financial amount', () => {
    const { projectNextAction, projectFollowUp } = app();
    const data = { studio: { handover: { access: true, billing: true, delivery: true, signoff: true },
        accounts: { github: { ...assigned, deliveryStatus: 'ready', renewalFeeMinor: 1234, renewalCurrency: 'EUR' } } } };
    assert.ok(projectFollowUp(data, now).lines.includes('Handover complete'));
    assert.equal(projectNextAction(data, now).label, 'Review service handover');
    assert.ok(!projectFollowUp(data, now).queues.includes('balance'));
    data.studio.accounts.github.deliveryStatus = 'handed-over';
    assert.equal(projectNextAction(data, now), null);
});

test('fee validation uses exact minor units; references exclude common secret formats', () => {
    const { studioFeeMinor, studioPublicReference } = app();
    assert.equal(studioFeeMinor(''), null);
    assert.equal(studioFeeMinor('0'), 0);
    assert.equal(studioFeeMinor('12.34'), 1234);
    assert.equal(studioFeeMinor('12,34'), 1234);
    for (const invalid of ['-1', '1e3', '.5', '12.345', 'NaN', '1000000000'])
        assert.throws(() => studioFeeMinor(invalid), /non-negative/);
    for (const safe of ['', 'example.com', 'org/repo', 'https://github.com/org/repo', 'public project'])
        assert.ok(studioPublicReference(safe), safe);
    for (const unsafe of ['user@example.com', 'https://example.com?token=private', 'https://user:pass@example.com',
        'password: example', 'ghp_abcdefghijklmnopqrstuvwxyz', 'sk-live_this_is_not_a_real_secret'])
        assert.ok(!studioPublicReference(unsafe), unsafe);
});

// Small DOM fixture, keeps the real render/read paths together without any live accounts.
function dom() {
    const roots = [];
    function element(tag = 'div') {
        return { tag, children: [], value: '', dataset: {}, classList: { add() {} }, append(...nodes) {
            for (const node of nodes) { node.parentElement = this; this.children.push(node); }
        }, after(node) { roots.push(node); }, replaceChildren() { this.children = []; },
        setAttribute() {}, addEventListener() {}, focus() { this.focused = true; },
        closest(tag) { return this.tag === tag ? this : this.parentElement?.closest(tag); } };
    }
    const form = element();
    const brief = element('textarea');
    brief.id = 'studio-brief';
    form.append(brief);
    roots.push(form);
    const modal = element(); modal.id = 'project-modal'; roots.push(modal);
    const find = (node, id) => node.id === id ? node : node.children.map(child => find(child, id)).find(Boolean);
    return { body: { style: {} }, createElement: element, getElementById(id) { return roots.map(root => find(root, id)).find(Boolean) ||
        (id.startsWith('p-') ? { value: id === 'p-status' ? 'active' : '' } : null); } };
}
test('render and read preserve legacy references, dates and unrelated provider metadata across projects', () => {
    const document = dom();
    const { renderStudioAccounts, readStudioAccounts } = app({ document });
    const first = { domain: { owner: 'client', reference: 'example.com', renewal: '2027-01-10', legacy: 'preserve' },
        old_service: { reference: 'public legacy service' } };
    renderStudioAccounts(first);
    const set = (id, value) => document.getElementById('studio-' + id + '-domain').value = value;
    set('owner', 'shared'); set('management', 'studio'); set('renewer', 'client');
    set('fee', '14.99'); set('currency', 'EUR'); set('delivery', 'ready');
    const saved = plain(readStudioAccounts(first));
    assert.deepEqual(saved.domain, { ...first.domain, owner: 'shared', managementOwner: 'studio', renewalOwner: 'client',
        renewalFeeMinor: 1499, renewalCurrency: 'EUR', deliveryStatus: 'ready' });
    assert.deepEqual(saved.old_service, first.old_service);
    assert.equal(Object.keys(saved).length, 2);
    renderStudioAccounts(saved);
    assert.equal(document.getElementById('studio-fee-domain').value, '14.99');
    assert.equal(document.getElementById('studio-delivery-domain').value, 'ready');
    assert.deepEqual(plain(readStudioAccounts(saved)), saved);
    renderStudioAccounts({});
    assert.equal(document.getElementById('studio-reference-domain').value, '');
    assert.equal(document.getElementById('studio-fee-domain').value, '');
    assert.deepEqual(plain(readStudioAccounts({})), {});
    set('reference', 'api key: private');
    assert.throws(() => readStudioAccounts({}), /public service name/);
    set('reference', 'example.com'); set('fee', '10');
    assert.throws(() => readStudioAccounts({}), /Choose the renewal fee currency/);
});

test('Save Changes only writes the selected project, preserves settlement/checklist, and handles denied writes', async () => {
    const document = dom();
    const alerts = [];
    const rows = {
        alpha: { studio: { handover: { access: true }, accounts: { github: { ...assigned, reference: 'alpha/repo' } } },
            settlement: { currency: 'EUR', paidMinor: 5000 } },
        beta: { studio: { accounts: { github: { reference: 'beta/repo' } } } }
    };
    const otherBefore = plain(rows.beta);
    let allowed = true;
    const writes = [];
    const { renderStudioAccounts, readStudioAccounts, setProject, saveProject } = app({
        document, systemAlert: title => alerts.push(title),
        firebase: { firestore: { FieldValue: { serverTimestamp: () => 1 } } },
        db: { collection(name) {
            assert.equal(name, 'projects');
            return { doc: id => ({ id }) };
        }, async runTransaction(work) {
            return work({ get: ref => ({ exists: !!rows[ref.id], data: () => plain(rows[ref.id]) }),
                update({ id }, patch) {
                    if (!allowed) throw new Error('permission-denied');
                    writes.push(id);
                    assert.ok(!Object.hasOwn(patch, 'settlement'));
                    Object.assign(rows[id], plain(patch));
                } });
        } }
    });
    const reopen = id => { setProject(plain(rows[id]), id); renderStudioAccounts(rows[id].studio.accounts); };
    reopen('alpha');
    document.getElementById('studio-fee-github').value = '0';
    document.getElementById('studio-currency-github').value = 'USD';
    document.getElementById('studio-delivery-github').value = 'handed-over';
    await saveProject();
    assert.deepEqual(writes, ['alpha']);
    assert.deepEqual(rows.beta, otherBefore);
    assert.deepEqual(rows.alpha.settlement, { currency: 'EUR', paidMinor: 5000 });
    assert.deepEqual(rows.alpha.studio.handover, { access: true });
    reopen('alpha');
    assert.equal(document.getElementById('studio-fee-github').value, '0.00');
    assert.equal(readStudioAccounts(rows.alpha.studio.accounts).github.deliveryStatus, 'handed-over');
    reopen('beta');
    assert.equal(document.getElementById('studio-reference-github').value, 'beta/repo');
    assert.equal(document.getElementById('studio-fee-github').value, '');
    allowed = false;
    document.getElementById('studio-owner-github').value = 'studio';
    await saveProject();
    assert.deepEqual(writes, ['alpha']);
    assert.deepEqual(rows.beta, otherBefore);
    assert.deepEqual(alerts, ['SAVE NOT CONFIRMED']);
});
