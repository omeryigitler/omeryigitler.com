const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = ['projects', 'visitors', 'project-onboarding', 'project-maintenance', 'project-support', 'project-modal']
    .map(name => fs.readFileSync(path.join(__dirname, '../src/admin', name + '.js'), 'utf8')).join('\n');

function editor(context) {
    const fields = { 'p-client': 'Synthetic studio', 'p-email': 'fixture@example.invalid', 'p-name': 'Example',
        'p-requests': 'Scope', 'p-delivery-on': '2028-02-29', 'studio-notes': 'Internal only' };
    const inputs = Object.fromEntries(Object.entries(fields).map(([id, value]) => [id, { id, value }]));
    const modal = { classList: { add() {} } };
    const document = { body: { style: {} }, getElementById: id => id === 'project-modal' ? modal : inputs[id] || null };
    return vm.runInNewContext(source + `
        ;currentProjectData = {};
        ({ calculatePriceForProject, deleteProject, select(id) {
            clearProjectInvitation();
            editingProjectId = id;
            currentProjectData = { id };
        }, state() { return [editingProjectId, pricingContextProjectId, pricingContextMessageId]; } })`,
    { document, window: {}, pricingContextProjectId: null, pricingContextMessageId: null, ...context });
}

test('new pricing draft keeps delivery and studio data on the project only, even after a double click', async () => {
    const drafts = [], handoffs = [];
    let release;
    const app = editor({ window: { openStartPricing: payload => handoffs.push(payload) },
        saveProjectToFirestore: data => new Promise(resolve => { drafts.push(data); release = resolve; }) });
    const first = app.calculatePriceForProject();
    await app.calculatePriceForProject();
    assert.equal(drafts.length, 1);
    assert.equal(drafts[0].dueDate, '2028-02-29');
    assert.equal(drafts[0].studio.notes, 'Internal only');
    release('alpha');
    await first;
    assert.equal(handoffs.length, 1);
    assert.equal(handoffs[0].projectId, 'alpha');
    assert.ok(!Object.hasOwn(handoffs[0], 'studio'));
    assert.ok(!Object.hasOwn(handoffs[0], 'dueDate'));
    assert.deepEqual(Array.from(app.state()), [null, 'alpha', null]);
});

test('a late pricing result cannot close or change the next project', async () => {
    let release;
    const handoffs = [];
    const app = editor({ window: { openStartPricing: payload => handoffs.push(payload) },
        saveProjectToFirestore: () => new Promise(resolve => { release = resolve; }) });
    const pending = app.calculatePriceForProject();
    app.select('beta');
    release('alpha');
    await pending;
    assert.deepEqual(Array.from(app.state()), ['beta', null, null]);
    assert.deepEqual(handoffs, []);
});

test('a stale delete confirmation cannot target a subsequently opened project', async () => {
    const deleted = [];
    let confirm;
    const app = editor({
        systemConfirm: () => new Promise(resolve => { confirm = resolve; }),
        db: { collection: () => ({ doc: id => ({ delete: () => deleted.push(id) }) }) }
    });
    app.select('alpha');
    const pending = app.deleteProject();
    app.select('beta');
    confirm(true);
    await pending;
    assert.deepEqual(deleted, []);
    assert.deepEqual(Array.from(app.state()), ['beta', null, null]);
});
