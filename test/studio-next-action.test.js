const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../src/admin/projects.js'), 'utf8');
const calls = [];
const context = { openProjectModal: async (...args) => calls.push(args) };
const { projectNextAction, openProjectNextAction } = vm.runInNewContext(source + '\n;({projectNextAction, openProjectNextAction})', context);
const now = new Date(2026, 11, 19, 12);
const action = (queues, dueOn, lines = []) => projectNextAction({ settlement: { dueOn } }, now, { queues, lines });
test('overdue and due-today balances take priority over review', () => {
    assert.equal(action(['balance', 'revisions'], '2026-12-18').tab, 'financials');
    assert.equal(action(['balance', 'approval'], '2026-12-19').label, 'Review payment due today');
});
test('revisions precede approvals and handover', () => {
    const result = action(['revisions', 'approval', 'handover'], '', ['Open revisions · 2']);
    assert.equal(result.tab, 'roadmap');
    assert.equal(result.reason, 'Open revisions · 2');
    assert.equal(action(['approval', 'handover'], '').label, 'Follow up on client approval');
    assert.equal(action(['handover'], '').tab, 'studio');
});
test('upcoming payment window excludes paid and distant balances', () => {
    assert.equal(action(['balance'], '2026-12-26').tab, 'financials');
    assert.equal(action(['balance'], '2026-12-27'), null);
    assert.equal(action([], '2026-12-18'), null);
    assert.equal(action(['balance'], ''), null);
});
test('card forwards project id and target tab', async () => {
    await openProjectNextAction({ dataset: { id: 'p1', nextTab: 'roadmap' } });
    assert.deepEqual(calls[0], ['p1', null, 'roadmap']);
});
