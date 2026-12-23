const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const source = ['search', 'workflow', 'project-roadmap', 'projects', 'project-onboarding', 'project-maintenance', 'project-support', 'project-modal']
    .map(name => fs.readFileSync(path.join(__dirname, '../src/admin', name + '.js'), 'utf8')).join('\n');
function app(context = {}) {
    return vm.runInNewContext(source + '\n;if (typeof fixtureProject !== "undefined") currentProjectData = fixtureProject; ({ changeRoadmapPhase, phaseReviewFingerprint, projectFollowUp, renderRoadmap, saveProject, finalApproveProject })',
        { window: {}, ...context });
}
const now = '2026-12-19T01:10:00.000Z';
const phase = 'p_design';
const { changeRoadmapPhase, phaseReviewFingerprint, projectFollowUp } = app();
const run = (roadmap, action, note = '', phaseId = phase) =>
    changeRoadmapPhase(roadmap, phaseId, action, note, phaseReviewFingerprint(roadmap[phaseId]), now);

test('review lifecycle retains versioned decisions, legacy fields and unrelated phases', () => {
    const original = { [phase]: { done: true, date: now, legacy: 'preserve' }, p_init: { done: true } };
    let roadmap = run(original, 'request');
    assert.equal(roadmap[phase].done, false);
    assert.equal(original[phase].done, true);
    assert.throws(() => run(roadmap, 'toggle'), /Record approval/);
    roadmap = run(roadmap, 'approve', 'Approved by client');
    roadmap = run(roadmap, 'toggle');
    assert.equal(roadmap[phase].done, true);
    assert.throws(() => run(roadmap, 'revise', '  '), /Add the requested changes/);
    roadmap = run(roadmap, 'revise', '  Adjust contrast  ');
    assert.equal(roadmap[phase].done, false);
    roadmap = run(roadmap, 'start');
    roadmap = run(roadmap, 'resubmit', 'Sent V2');
    roadmap = run(roadmap, 'approve');
    assert.equal(roadmap[phase].review.version, 2);
    assert.equal(roadmap[phase].review.history.map(event => event.version).join(','), '1,1,1,1,2,2');
    assert.equal(roadmap[phase].review.history[1].note, 'Approved by client');
    assert.equal(roadmap[phase].review.history[2].note, 'Adjust contrast');
    assert.equal(roadmap[phase].legacy, 'preserve');
    assert.equal(roadmap.p_init, original.p_init);
});

test('rejects stale approvals, unavailable actions and oversized notes without changing the prior snapshot', () => {
    const pending = run({}, 'request');
    const changed = run(run(pending, 'revise', 'New direction'), 'resubmit');
    assert.throws(() => changeRoadmapPhase(changed, phase, 'approve', '',
        phaseReviewFingerprint(pending[phase]), now), /changed in another tab/);
    assert.throws(() => run({}, 'approve'), /not available/);
    assert.throws(() => run({}, 'request', 'x'.repeat(501)), /500 characters/);
    assert.throws(() => run({}, 'request', '', 'unknown'), /Invalid project phase/);
    assert.equal(changed[phase].review.status, 'pending');
});

test('open reviews appear in project queues and keep delivery open even when the checklist is complete', () => {
    const handover = { access: true, billing: true, delivery: true, signoff: true };
    const studio = { handover };
    const date = new Date(now);
    let roadmap = run({}, 'request');
    assert.throws(() => run(roadmap, 'toggle', '', 'p_deploy'), /Record approval/);
    let followUp = projectFollowUp({ roadmap, studio }, date);
    assert.ok(followUp.queues.includes('approval'));
    assert.ok(followUp.queues.includes('handover'));
    assert.ok(followUp.lines.includes('Handover checklist complete · client review open'));
    roadmap = run(roadmap, 'revise', 'New design');
    followUp = projectFollowUp({ roadmap, studio }, date);
    assert.ok(followUp.queues.includes('revisions'));
    assert.ok(!followUp.queues.includes('approval'));
    roadmap = run(run(roadmap, 'resubmit'), 'approve');
    assert.equal(run(roadmap, 'toggle', '', 'p_deploy').p_deploy.done, true);
    followUp = projectFollowUp({ roadmap, studio }, date);
    assert.ok(followUp.lines.includes('Handover complete'));
    assert.ok(!followUp.queues.includes('handover'));
});

test('a later revision reopens deployment without dropping prior decisions', () => {
    let roadmap = run(run({}, 'request'), 'approve');
    roadmap = run(roadmap, 'toggle', '', 'p_deploy');
    const revised = run(roadmap, 'revise', 'Update navigation');
    assert.equal(roadmap.p_deploy.done, true);
    assert.equal(revised.p_deploy.done, false);
    assert.equal(revised[phase].review.history[1].status, 'approved');
    assert.throws(() => run(revised, 'toggle', '', 'p_deploy'), /Record approval/);
});

test('both final approval and archiving check the latest project before closing it', async () => {
    const row = { roadmap: run({}, 'request'), status: 'active' };
    const alerts = [];
    const status = { value: 'completed' };
    const { saveProject, finalApproveProject } = app({
        editingProjectId: 'p', fixtureProject: { roadmap: {} }, // stale tab
        document: { getElementById: id => id === 'p-status' ? status : id.startsWith('p-') ? { value: '' } : null },
        systemConfirm: async () => true,
        systemAlert: title => alerts.push(title),
        firebase: { firestore: { FieldValue: { serverTimestamp: () => now, arrayUnion: event => [event] } } },
        db: {
            collection: name => ({ doc: id => name + '/' + id }),
            runTransaction: work => work({
                get: ref => ({ exists: ref === 'projects/p', data: () => row }),
                update: (_, patch) => Object.assign(row, patch)
            })
        }
    });
    await saveProject();
    assert.equal(row.status, 'active');
    row.roadmap = run(row.roadmap, 'revise', 'Adjust contrast');
    await finalApproveProject();
    assert.equal(row.finalApproved, undefined);
    assert.deepEqual(alerts, ['CLIENT REVIEW OPEN', 'CLIENT REVIEW OPEN']);
    row.roadmap = run(run(row.roadmap, 'resubmit'), 'approve');
    status.value = 'active';
    await finalApproveProject();
    assert.equal(row.status, 'completed');
    assert.equal(status.value, row.status);
    assert.equal(row.finalApproved, true);
    assert.equal(row.workflowHistory[0].stage, 'approved');
    row.status = 'active';
    await finalApproveProject();
    assert.equal(row.status, 'completed');
});

test('admin Roadmap writes through its transaction, escapes notes, and leaves state unchanged on save failure', async () => {
    let roadmap = {};
    let status = 'completed';
    let rejectWrite = false;
    const container = {
        setAttribute() {}, removeAttribute() {}, querySelector() { return null; },
        prepend(notice) { this.error = notice.textContent; },
        contains() { return true; }
    };
    const project = { roadmap, studio: {} };
    const note = { value: '<b>Review</b>' };
    const projectId = 'synthetic-project';
    const { renderRoadmap } = app({
        editingProjectId: projectId, fixtureProject: project,
        document: {
            getElementById(id) { return id === 'roadmap-container' ? container : id === phase + '-note' ? note : null; },
            createElement() { return { dataset: {}, setAttribute() {}, focus() {} }; }
        },
        db: {
            collection(name) { assert.equal(name, 'projects'); return { doc(id) { assert.equal(id, projectId); return { id }; } }; },
            async runTransaction(work) {
                if (rejectWrite) throw new Error('offline');
                const result = await work({
                    get: async () => ({ exists: true, data: () => ({ roadmap, status }) }),
                    update(_ref, patch) { roadmap = patch.roadmap; }
                });
                return result;
            }
        }
    });
    renderRoadmap(roadmap);
    const click = async action => {
        const button = { dataset: { phase, action } };
        container.onclick({ target: { closest: () => button } });
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(button.disabled, false);
    };
    await click('request');
    assert.match(container.error, /Reopen the project/);
    assert.equal(roadmap[phase], undefined);
    status = 'active';
    await click('request');
    assert.match(container.innerHTML, /Awaiting approval · Version 1/);
    assert.match(container.innerHTML, /&lt;b&gt;Review&lt;\/b&gt;/);
    assert.doesNotMatch(container.innerHTML, /<b>Review<\/b>/);
    rejectWrite = true;
    await click('approve');
    assert.match(container.error, /Could not confirm/);
    assert.equal(project.roadmap[phase].review.status, 'pending');
    assert.equal(roadmap[phase].review.status, 'pending');
});
