const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = ['search', 'project-roadmap', 'project-calendar', 'projects', 'project-onboarding',
    'project-settlement', 'project-maintenance', 'project-support', 'project-modal']
    .map(name => fs.readFileSync(path.join(__dirname, '../src/admin', name + '.js'), 'utf8')).join('\n');
const { workCalendarToday, workCalendarRange, workCalendarDays, projectDailyWork, projectNextAction,
    dailyWorkView, dailyWorkTaskMarkup } = vm.runInNewContext(source + `
    ;({ workCalendarToday, workCalendarRange, workCalendarDays, projectDailyWork, projectNextAction,
        dailyWorkView, dailyWorkTaskMarkup })`, { window: {} });
const now = new Date(2026, 11, 23, 0, 5);
const today = '2026-12-23';
const week = workCalendarRange('week', today);
const handover = { access: true, delivery: true, billing: true, signoff: true };
const ticket = { title: 'Calendar issue', followUpOn: today, responsible: 'studio', status: 'waiting', priority: 'high', category: 'bug' };
const payment = { currency: 'EUR', total: 2400, received: 900, deposit: 0, dueOn: today };
const renewal = { renewal: today, owner: 'client', managementOwner: 'studio', renewalOwner: 'studio' };
const tasks = (data, id = 'a') => projectDailyWork(id, data, now);
const agenda = (work, range = week, filters) =>
    Array.from(workCalendarDays(dailyWorkView(work, filters).items, range)).flatMap(day => Array.from(day.items));

test('week runs from Monday to Sunday across years and uses the local date at midnight', () => {
    assert.equal(workCalendarToday(now), today);
    assert.equal(workCalendarToday(new Date(2026, 11, 22, 23, 59)), '2026-12-22');
    const range = workCalendarRange('week', '2027-01-03');
    assert.equal(range.first, '2026-12-28');
    assert.equal(range.last, '2027-01-03');
    assert.equal(workCalendarRange('week', range.first, -1).last, '2026-12-27');
    assert.equal(workCalendarRange('week', range.last, 1).first, '2027-01-04');
    assert.equal(workCalendarRange('week', '2026-03-29').first, '2026-03-23');
    assert.equal(workCalendarRange('week', '2026-10-25').last, '2026-10-25');
});

test('month navigation handles leap years, the 31st, six-row calendars and invalid input', () => {
    const leap = workCalendarRange('month', '2028-01-31', 1);
    assert.equal(leap.length, 29);
    assert.equal(leap.first, '2028-02-01');
    assert.equal(leap.last, '2028-02-29');
    assert.equal(leap.padding, 1);
    assert.equal(workCalendarRange('month', '2029-03-31', -1).length, 28);
    assert.equal(workCalendarRange('month', '2026-12-31', 1).first, '2027-01-01');
    assert.equal(workCalendarRange('month', '2026-03-01').padding, 6);
    assert.throws(() => workCalendarRange('week', '2026-02-29'), /Invalid calendar date/);
    const days = workCalendarDays([{ date: '2028-01-31' }, { date: '2028-02-29' }, {date: '2028-03-01'}], leap);
    assert.equal(days.length, 29);
    assert.equal(days[28].items.length, 1);
    assert.equal(days.flatMap(day => day.items).length, 1);
});

test('one project deadline uses the canonical or legacy field, never an inferred checklist or review date', () => {
    const data = { dueDate: today, deliveryDate: '2026-12-24', workflowStage: 'approved',
        roadmap: { p_design: { review: { status: 'revision' }, date: today } } };
    const work = tasks(data);
    assert.equal(agenda(work).length, 1);
    assert.equal(agenda(work)[0].type, 'delivery');
    assert.equal(agenda(work)[0].section, 'delivery');
    assert.equal(agenda(work)[0].date, today);
    assert.equal(dailyWorkView(work).counts.undated, 5);
    assert.equal(projectNextAction(data, now).label, 'Resolve open revisions');
    assert.equal(agenda(tasks({ deliveryDate: today }))[0].date, today);
    assert.equal(agenda(tasks({ dueDate: '2026-02-31', deliveryDate: today }))[0].date, today);
    for (const patch of [{ status: 'completed' }, { roadmap: { p_deploy: { done: true } } }])
        assert.equal(agenda(tasks({ ...data, ...patch })).length, 0);
});

test('deadlines are chronological with existing task priority for ties, scoped ids and archive filters', () => {
    const a = { name: 'Alpha', settlement: payment, dueDate: today,
        studio: { handover, accounts: { domain: renewal }, maintenance: { state: 'recorded', startsOn: '2026-11-01',
            endsOn: '2026-12-24', responsibleParty: 'client', supportStatus: 'waiting-client', supportDueOn: '2026-12-22' } },
        supportRequests: { same: ticket, closed: { ...ticket, status: 'resolved' } } };
    const b = { name: 'Beta', status: 'completed', studio: { handover },
        supportRequests: { same: { ...ticket, priority: 'low', responsible: 'client', assignee: 'Beta QA' } } };
    const original = JSON.stringify([a, b]);
    const work = [...tasks(a), ...tasks(b, 'b')];
    const rows = agenda(work);
    assert.deepEqual(rows.map(row => row.type), ['support', 'payment', 'renewal', 'support', 'support', 'delivery', 'maintenance']);
    assert.equal(rows[0].section, 'maintenance');
    assert.equal(rows[2].service, 'domain');
    assert.equal(rows[3].projectId, 'a');
    assert.equal(rows[4].projectId, 'b');
    assert.equal(rows[3].requestId, rows[4].requestId);
    assert.equal(new Set(rows.map(row => row.id)).size, rows.length);
    assert.deepEqual(agenda(work, week, { scope: 'archived', responsible: 'assignee:Beta QA', type: 'support' }), [rows[4]]);
    assert.equal(agenda(work, week, { scope: 'open', responsible: 'party:Studio', type: 'renewal' }).length, 1);
    assert.equal(JSON.stringify([a, b]), original);
});

test('maintenance only shows actual recorded start and end dates, with no projected renewals', () => {
    const maintenance = { state: 'recorded', startsOn: '2026-12-24', endsOn: '2026-12-25', renewalPeriod: 'monthly', responsibleParty: 'client' };
    const dates = patch => agenda(tasks({ studio: { maintenance: { ...maintenance, ...patch } } })).map(item => item.date);
    assert.deepEqual(dates({}), ['2026-12-24', '2026-12-25']);
    assert.deepEqual(dates({ startsOn: today, endsOn: '' }), [today]);
    assert.deepEqual(dates({ startsOn: '2026-12-22' }), ['2026-12-25']);
    assert.deepEqual(dates({ endsOn: '2026-12-24' }), ['2026-12-24']);
    assert.deepEqual(dates({ state: 'draft' }), []);
    assert.deepEqual(dates({ startsOn: '2026-12-26' }), []);
});

test('undated, invalid, paid and resolved items cannot become spurious deadlines', () => {
    const data = { settlement: { ...payment, dueOn: '2026-02-31' },
        supportRequests: { first: { ...ticket, followUpOn: 'invalid' }, second: { ...ticket, status: 'resolved' } } };
    const work = tasks(data);
    assert.equal(dailyWorkView(work).counts.undated, 2);
    assert.equal(agenda(work).length, 0);
    assert.equal(projectNextAction({ settlement: data.settlement }, now), null);
    assert.equal(agenda(tasks({ settlement: { ...payment, received: payment.total } })).length, 0);
    assert.equal(agenda(tasks({ studio: { accounts: { domain: { ...renewal, owner: 'not-applicable' } } } })).length, 0);
});

test('agenda rows escape record text and preserve only their project and destination', () => {
    const rows = tasks({ name: '<img src=x>', supportRequests: {
        report: { ...ticket, title: '<script>hello</script>', assignee: 'QA & Help', description: 'private detail' } } }, 'a"b');
    const html = dailyWorkTaskMarkup(rows[0]);
    assert.doesNotMatch(html, /<img|<script>|private detail/);
    assert.match(html, /QA &amp; Help/);
    assert.match(html, /data-id="a&quot;b"/);
    assert.match(html, /data-next-request="report"/);
});

test('delivery edits preserve untouched legacy data and cannot resurrect a cleared fallback', () => {
    const field = { value: today, validity: {}, focus() { this.focused = true; } };
    const alerts = [];
    const read = vm.runInNewContext(source + '\n;switchProjectTab = () => {}; readProjectDelivery', {
        window: {}, document: { getElementById: id => id === 'p-delivery-on' ? field : null },
        systemAlert: title => alerts.push(title)
    });
    const data = { deliveryDate: today };
    const patch = row => JSON.parse(JSON.stringify(read(row)));
    assert.deepEqual(patch(data), {});
    assert.deepEqual(patch({}), { dueDate: today });
    field.value = '2028-02-29';
    assert.deepEqual(patch(data), { dueDate: field.value, deliveryDate: field.value });
    field.value = '';
    assert.deepEqual(patch({ dueDate: 'invalid' }), {});
    const cleared = patch({ ...data, dueDate: '2027-01-03' });
    assert.deepEqual(cleared, { dueDate: null, deliveryDate: null });
    assert.equal(tasks({ ...data, ...cleared }).length, 0);
    for (const invalid of ['2026-02-29', '0000-01-01', '2027-01-01T22:00:00Z', '']) {
        field.value = invalid;
        field.validity.badInput = !invalid;
        assert.equal(read(data), null);
    }
    assert.equal(alerts.length, 4);
    assert.ok(alerts.every(title => title === 'CHECK DELIVERY DATE'));
    assert.equal(field.focused, true);
});
