const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function workspace(context = {}) {
    const source = ['search', 'collection-ui', 'project-roadmap', 'projects', 'project-onboarding', 'project-maintenance', 'project-support', 'project-modal']
        .map(name => fs.readFileSync(path.join(__dirname, '../src/admin', name + '.js'), 'utf8')).join('\n');
    return vm.runInNewContext(source + '\n;({ projectFollowUp, loadProjects, handleGlobalSearch })', {
        window: {}, activeTab: 'projects', projectsUnsubscribe: null, ...context
    });
}
const now = new Date(2026, 2, 20, 23, 45);
const { projectFollowUp } = workspace();

test('pending links expire at the exact deadline, revoked links never count as waiting', () => {
    const brief = (status, expiresAt) => projectFollowUp({ onboarding: { status, expiresAt } }, now);
    assert.ok(brief('pending', now.getTime() + 1).queues.includes('waiting'));
    assert.ok(brief('pending', now.getTime()).queues.includes('expired'));
    assert.ok(brief('submitted', null).queues.includes('received'));
    assert.deepEqual(Array.from(brief('revoked', null).queues), ['all', 'maintenance-none']);
});

test('renewals count each project once, skip unused services and respect local calendar boundaries', () => {
    const summary = accounts => projectFollowUp({ studio: { accounts } }, now);
    const domain = { renewal: '2026-04-19' };
    assert.ok(summary({ domain }).lines.includes('Domain renewal · in 30d'));
    assert.ok(summary({ domain, github: { renewal: '2026-03-19' } }).lines.includes('GitHub renewal · 1d past (+1)'));
    assert.ok(summary({ vercel: { renewal: '2026-03-20' } }).lines.includes('Vercel renewal · today'));
    const distant = summary({
        domain: { renewal: '2026-04-20' }, github: { renewal: '2026-02-31' },
        netlify: { owner: 'not-applicable', renewal: '2026-03-20' }
    });
    assert.ok(!distant.queues.includes('renewal'));
    assert.ok(distant.queues.includes('ownership'));
});

test('handover starts on approval, archive, deployment or recorded work and clears after all four tasks', () => {
    const handover = { access: true, delivery: true };
    assert.deepEqual(Array.from(projectFollowUp({}, now).queues), ['all', 'maintenance-none']);
    for (const data of [{ workflowStage: 'approved' }, { status: 'completed' }, { roadmap: { p_deploy: { done: true } } }])
        assert.ok(projectFollowUp(data, now).queues.includes('handover'));
    assert.ok(projectFollowUp({ studio: { handover } }, now).lines.includes('Handover · 2 left · Billing'));
    Object.assign(handover, { billing: true, signoff: true });
    assert.ok(projectFollowUp({ studio: { handover } }, now).lines.includes('Handover complete'));
});

test('queue, search and snapshot updates share one subscription and keep brief answers off cards', () => {
    let push, subscriptions = 0;
    const element = () => ({ dataset: {}, children: [], append(child) { this.children.push(child); },
        before(bar) { this.bar = bar; }, querySelectorAll() { return this.children; }, setAttribute() {} });
    const grid = element();
    const app = workspace({
        document: { createElement: element, getElementById: id => id === 'projects-grid' ? grid :
            id === 'project-queues' ? grid.bar : id === 'project-trash' ? null : element() },
        setTimeout() {}, clearTimeout() {},
        db: { collection: () => ({ onSnapshot(fn) { subscriptions++; push = fn; return () => {}; } }) }
    });
    app.loadProjects();
    app.loadProjects();
    const projects = [
        { name: 'Pending client', status: 'pending', projectNumber: 'PR-01' },
        { name: 'Archived client', status: 'completed' },
        { name: 'New client', onboarding: { status: 'submitted', answers: { business: 'private value' } } }
    ];
    const update = () => push(projects.map((row, id) => ({ id, data: () => row })));
    update();
    assert.match(grid.innerHTML, /Pending client/);
    assert.doesNotMatch(grid.innerHTML, /Archived client|private value/);
    grid.bar.onclick({ target: { dataset: { queue: 'received' } } });
    assert.doesNotMatch(grid.innerHTML, /Pending client/);
    app.handleGlobalSearch('PR-01');
    assert.match(grid.innerHTML, /No matching projects/);
    projects[0].onboarding = { status: 'submitted' };
    update();
    assert.match(grid.innerHTML, /Pending client/);
    assert.equal(subscriptions, 1);
});
