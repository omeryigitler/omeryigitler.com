// Opt-in real Chromium check. Run build:admin and build:css first.
// All admin UI source is real; persistence and authentication are an isolated
// in-memory fixture, never Firebase, Startpage, or production API.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const chromium = require('@sparticuz/chromium');
const puppeteer = require('puppeteer-core');
const fixtureBackend = require('../test/helpers/studio-project-fixture.cjs');
const operations = require('../lib/studio-projects');
const payments = require('../lib/studio-settlement');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const css = ['styles', 'admin', 'start-agency-embed', 'workspace-controls']
    .map(name => read('public/assets/css/' + name + '.css')).join('\n');
const html = read('src/pages/admin.html').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<link\b[^>]*>/gi, '').replace(/<img\b[^>]*>/gi, '')
    .replace('</head>', '<style>' + css + '</style></head>');
const source = read('public/assets/js/admin-app.js');
const manifest = JSON.parse(read('src/admin/manifest.json'));
assert.ok(source === manifest.map(file => read('src/admin/' + file)).join(''), 'Run build:admin before this check.');
const fixture = `
const firebase = { firestore: { FieldValue: { serverTimestamp: () => 'synthetic-timestamp' } } };
const handoffs = [];
window.openStartPricing = payload => handoffs.push(payload);
const calendar = offset => { const date = new Date(); date.setDate(date.getDate() + offset);
    return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-'); };
const allDone = { access: true, billing: true, delivery: true, signoff: true };
const account = { owner: 'client', managementOwner: 'studio', renewalOwner: 'studio', deliveryStatus: 'handed-over' };
const ticketInput = { status: 'open', title: 'Alpha issue', priority: 'urgent', category: 'bug', responsible: 'studio',
    assignee: 'Synthetic QA', followUpOn: calendar(-1), description: '', nextAction: 'Investigate', resolutionNote: '' };
const at = new Date().toISOString();
const records = {
    alpha: { name: 'Alpha fixture', clientName:'Test studio', status: 'active', deliveryDate: calendar(0), done:'Legacy work', todo:'Legacy task', currency: 'EUR', settlement: { currency:'EUR', total:10000, received:0, deposit:0, signedOn:'', dueOn:calendar(-1) },
        roadmap: { p_design: { review: { status:'pending' } } },
        studio: { handover: allDone, notes:'Fixture notes', goals:'Legacy scope', accounts: { domain: { ...account, renewal: calendar(0) } },
            maintenance: { state:'recorded', startsOn:calendar(-40), endsOn:calendar(2), responsibleParty:'studio', currency:'EUR', feeMinor:1000 } },
        supportRequests: changeSupportRequests({}, 'same', 0, ticketInput, at).records },
    beta: { name:'Beta fixture', status:'completed', currency:'EUR',
        studio: { handover: allDone, accounts: { github:{ ...account, renewal:calendar(3) } },
            maintenance: { supportStatus:'waiting-client', supportDueOn:calendar(-2) } },
        supportRequests: changeSupportRequests({}, 'same', 0, {...ticketInput,title:'Beta issue', priority:'normal', followUpOn:calendar(1)}, at).records }
};
let reads=0, writes=0, subscriptions=0, deny=false, denyRead=false, listener=null, stopWithError=null;
const snapshot = id => ({ id, exists: Object.hasOwn(records,id), data: () => structuredClone(records[id]) });
const emit = () => listener?.(Object.keys(records).map(snapshot));
const apply = (id, patch) => { if (deny || !Object.hasOwn(records,id)) throw Error('permission-denied');
    records[id] = {...records[id], ...structuredClone(patch)}; writes++; emit(); };
window.fetch = async (url, opts) => {
    if (deny || denyRead || opts.method !== 'POST') throw Error('permission-denied');
    const { result, projects } = await window.fixtureOperation(url, JSON.parse(opts.body), records);
    if (result.ok) { Object.assign(records, projects); emit(); }
    return { ok: result.ok, json: async () => result };
};
db = {
    collection(name) {
        if (name === 'clients') return { get: async () => ({docs:[{ id:'fixture', data: () => ({ name:'Test studio', email:'studio@example.invalid' }) }]}) };
        if (name !== 'projects') throw Error('Unexpected collection: '+name);
        return { onSnapshot(fn, onError) { subscriptions++; listener=fn; stopWithError=onError; queueMicrotask(emit); return () => {listener=null;}; },
            doc(id) { return { id, get: async () => {reads++; if (denyRead) throw Error('permission-denied'); return snapshot(id);}, update: async patch => apply(id,patch) }; } };
    },
    async runTransaction(fn) { const result = await fn({get: async ref => snapshot(ref.id), update: (ref,patch) => apply(ref.id,patch)}); return result; }
};
document.documentElement.classList.add('start-agency-embed');
switchTab('projects');
`;
async function run() {
    const server = http.createServer((req, res) => {
        if (req.url !== '/') { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8',
            'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'" });
        res.end(html);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    let browser;
    try {
        const url = 'http://127.0.0.1:' + server.address().port + '/';
        const executablePath = await chromium.executablePath();
        browser = await puppeteer.launch({ args: chromium.args, executablePath, headless: true });
        console.log('Launched ' + await browser.version());
        for (const width of [1440,390]) {
            const page = await browser.newPage();
            const backend = fixtureBackend();
            backend.seed('clients/fixture', { name: 'Test studio', email: 'studio@example.invalid' });
            await page.exposeFunction('fixtureOperation', async (url, body, records) => {
                for (const [id, data] of Object.entries(records)) backend.seed('projects/' + id, data);
                const handler = {
                    '/api/agent?action=studio-project-manage': operations.run,
                    '/api/agent?action=studio-settlement-save': payments.save
                }[url];
                assert.equal(typeof handler, 'function', 'Unexpected local request');
                try {
                    const result = await handler(body, backend.actor, backend);
                    const projects = Object.fromEntries([...backend.rows].filter(([key]) => key.startsWith('projects/'))
                        .map(([key, data]) => [key.split('/')[1], data]));
                    return { result: { ok: true, ...result }, projects };
                } catch (error) {
                    return { result: { ok: false, error: error.message } };
                }
            });
            const errors = [];
            page.on('pageerror', err => errors.push(err.message));
            page.on('console', message => { if (message.type() === 'error' && !/Content Security Policy|favicon.ico|Failed to load resource/.test(message.text())) errors.push(message.text()); });
            await page.setViewport({ width, height: 900 });
            await page.setRequestInterception(true);
            page.on('request', request => request.url() === url ? request.continue() : request.abort());
            await page.goto(url);
            await page.addScriptTag({ content: read('public/assets/js/system-modals.js') });
            await page.addScriptTag({ content: read('public/assets/js/workspace-controls.js') });
            // Classic script function declarations are hoisted; fixture is
            // appended so actual handlers are present before the listener starts.
            await page.addScriptTag({ content: source + '\n' + fixture });
            const wait = predicate => page.waitForFunction(predicate, { timeout: 5000 });
            assert.deepEqual(errors, []);
            await wait(() => document.querySelectorAll('[data-daily-task]').length >= 7);
            await page.click('[data-daily-summary]');
            const readValue = selector => page.$eval(selector, el => el.value);
            const select = (selector, value) => page.select(selector,value);
            const set = (selector, value) => page.$eval(selector, (el,value) => {el.value=value; el.dispatchEvent(new Event('input',{bubbles:true}));}, value);
            const count = () => page.$$eval('[data-daily-task]', els => els.length);
            const list = () => page.$$eval('[data-daily-task]', els => els.map(el => ({ id:el.dataset.id, tab:el.dataset.nextTab, request:el.dataset.nextRequest, text:el.innerText })));
            const clickTask = async (id, text) => {
                const elements = await page.$$('[data-daily-task]');
                for (const el of elements) {
                    if (await el.evaluate((node, id, text) => node.dataset.id === id && node.innerText.includes(text), id,text)) { await el.click(); return; }
                }
                throw Error('Task not found: '+id+' / '+text);
            };
            const hidden = () => wait(() => document.getElementById('project-modal').classList.contains('hidden'));
            const dialog = async (title, confirm = true) => {
                await page.waitForSelector('#system-modal:not(.hidden)', {timeout: 3000});
                assert.equal(await page.$eval('#modal-title', el => el.innerText), title);
                await page.click(confirm ? '#modal-confirm-btn' : '#modal-cancel-btn');
                await wait(() => document.getElementById('system-modal').classList.contains('hidden'));
            };
            const cancel = () => page.click('[aria-label="Close project"]');
            const close = async (discard = false) => {
                await cancel();
                if (discard) await dialog('DISCARD EDITS');
                await hidden();
            };
            const saveProjectButton = 'button[onclick="saveProject()"]';
            const pricingButton = 'button[onclick="calculatePriceForProject()"]';
            const initial = await list();
            assert.match(initial[0].text,/overdue payment/);
            assert.match(initial[1].text,/service renewal due today/);
            assert.ok(initial.some(item => item.id === 'beta' && item.text.includes('Archived')));
            assert.equal(await page.evaluate(() => writes),0);
            assert.equal(await page.evaluate(() => subscriptions),1);
            // Calendar operates on the same snapshot. Exercise the visible
            // workspace comboboxes as well as native dates and task buttons.
            const show = mode => page.click('[data-work-view="' + mode + '"]');
            const move = name => page.click('[data-calendar-action="' + name + '"]');
            const jump = value => page.$eval('[data-calendar-jump]', (input, value) => {
                input.value = value;
                input.dispatchEvent(new Event('change', { bubbles: true }));
            }, value);
            const filter = async (name, value) => {
                const selector = '[data-daily-' + name + ']';
                const index = await page.$eval(selector, (el, value) => Array.from(el.options).findIndex(opt => opt.value === value), value);
                assert.ok(index >= 0);
                await page.click(selector + ' + [role="combobox"]');
                await page.click(selector + ' ~ [role="listbox"] button:nth-child(' + (index + 1) + ')');
                assert.equal(await readValue(selector), value);
            };
            const today = await page.evaluate(() => calendar(0));
            const chosen = '[data-calendar-day="' + today + '"]';
            const checkGrid = async (min, max) => {
                const layout = await page.evaluate(() => {
                    const panel = document.getElementById('project-daily-work');
                    const grid = panel.querySelector('[data-calendar-grid]');
                    const cells = [...grid.querySelectorAll('button')];
                    return { length: cells.length, overflow: panel.scrollWidth - panel.clientWidth,
                        gridOverflow: grid.scrollWidth - grid.clientWidth,
                        inside: cells.every(cell => {
                            const rect = cell.getBoundingClientRect();
                            return rect.left >= 0 && rect.right <= innerWidth && rect.width >= 32 && rect.height >= 40;
                        }) };
                });
                assert.ok(layout.length >= min && layout.length <= max && layout.inside &&
                    layout.overflow <= 1 && layout.gridOverflow <= 1, JSON.stringify(layout));
            };
            await show('week');
            await checkGrid(7, 7);
            assert.equal(await page.$eval(chosen, node => node.getAttribute('aria-current')), 'date');
            assert.equal(await page.$eval(chosen + ' strong', node => node.textContent), '2');
            await move('next');
            assert.equal(await page.$(chosen), null);
            await move('previous');
            await page.click(chosen);
            assert.deepEqual((await list()).map(item => item.tab), ['studio', 'roadmap']);
            await clickTask('alpha', 'Domain renewal');
            await wait(() => document.getElementById('studio-renewal-domain')?.closest('details').open);
            assert.equal(await page.evaluate(() => editingProjectId), 'alpha');
            await close();
            await clickTask('alpha', 'Review project delivery');
            await wait(() => document.activeElement?.id === 'p_deploy-title');
            assert.equal(await page.evaluate(() => currentTab), 'roadmap');
            await close();
            await show('month');
            await checkGrid(28, 31);
            await jump('2028-02-29');
            await checkGrid(29, 29);
            assert.equal(await count(), 0);
            assert.match(await page.$eval('[data-daily-list]', el => el.innerText), /No deadlines/);
            await move('next');
            assert.equal(await readValue('[data-calendar-jump]'), '2028-03-01');
            await move('today');
            assert.equal(await count(), 2);
            await move('period');
            await filter('type', 'support');
            await filter('scope', 'archived');
            await filter('responsible', 'assignee:Synthetic QA');
            await jump(await page.evaluate(() => calendar(1)));
            assert.equal(await count(), 1);
            await page.evaluate(() => emit());
            assert.equal(await count(), 1);
            assert.equal((await list())[0].id, 'beta');
            await clickTask('beta', 'Beta issue');
            await wait(() => document.getElementById('support-field-title')?.value === 'Beta issue');
            await close();
            await filter('responsible', 'all');
            await filter('scope', 'all');
            await filter('type', 'all');
            await jump(await page.evaluate(() => calendar(-1)));
            await clickTask('alpha', 'Review overdue payment');
            await wait(() => currentTab === 'financials' && !!document.getElementById('project-settlement'));
            await close();
            await jump(await page.evaluate(() => calendar(2)));
            await clickTask('alpha', 'Maintenance ends');
            await wait(() => document.getElementById('studio-maintenance')?.open);
            await close();
            await move('undated');
            assert.equal(await readValue('[data-daily-date]'), 'undated');
            assert.equal(await count(), 1);
            await filter('date', 'all');
            assert.equal(await page.evaluate(() => writes), 0);
            assert.equal(await page.evaluate(() => subscriptions), 1);
            console.log(width + 'px: week/month, real controls, date navigation, scoped links, layout and read-only queue passed');
            // Card filtering/search does not hide work across accessible projects.
            await page.evaluate(() => handleGlobalSearch('Alpha'));
            assert.equal(await count(),initial.length);
            await select('[data-daily-scope]','archived');
            assert.ok((await list()).every(item => item.id === 'beta'));
            await select('[data-daily-date]','today'); assert.equal(await count(),0);
            await select('[data-daily-date]','all'); await select('[data-daily-scope]','all');
            await select('[data-daily-type]','support'); await select('[data-daily-responsible]','assignee:Synthetic QA');
            assert.equal(await count(),2);
            const betaBefore = await page.evaluate(() => JSON.stringify(records.beta));
            await clickTask('alpha','Alpha issue');
            await wait(() => document.getElementById('support-field-title')?.value === 'Alpha issue');
            assert.equal(await page.evaluate(() => currentTab),'studio');
            await set('#support-field-nextAction', 'Preserve this draft');
            await page.click(saveProjectButton);
            await dialog('SAVE REQUEST FIRST');
            await page.click(pricingButton);
            await dialog('SAVE REQUEST FIRST');
            await cancel();
            await dialog('DISCARD EDITS', false);
            assert.equal(await readValue('#support-field-nextAction'), 'Preserve this draft');
            assert.equal(await page.evaluate(() => writes + handoffs.length), 0);
            await select('#support-field-status','resolved');
            await set('#support-field-resolutionNote','Synthetic resolution');
            const buttonByText = async text => {
                const candidates = await page.$$('#studio-support button');
                for (const el of candidates) if (await el.evaluate((node,text) => node.textContent === text,text)) { await el.click(); return; }
                throw Error('Button not found: '+text);
            };
            await buttonByText('Save request');
            await wait(() => records.alpha.supportRequests.same.status === 'resolved');
            await wait(() => document.getElementById('support-field-status')?.value === 'resolved');
            assert.equal(await count(),1);
            await select('#support-field-status','open'); await buttonByText('Save request');
            await wait(() => records.alpha.supportRequests.same.status === 'open');
            await wait(() => document.getElementById('support-field-status')?.value === 'open');
            assert.equal(await count(),2);
            await buttonByText('New support request');
            await set('#support-field-title','Second synthetic request');
            await set('#support-field-assignee','Synthetic QA');
            await buttonByText('Save request');
            await wait(() => Object.keys(records.alpha.supportRequests).length === 2);
            await wait(() => document.getElementById('support-field-title')?.value === 'Second synthetic request');
            assert.equal(await count(),3);
            assert.deepEqual(await page.evaluate(() => records.alpha.supportRequests.same.history.map(event => event.type)),['created','resolved','reopened']);
            await close();
            await clickTask('beta','Beta issue');
            await wait(() => document.getElementById('support-field-title')?.value === 'Beta issue');
            await close();
            await select('[data-daily-type]','all'); await select('[data-daily-responsible]','all');
            await clickTask('alpha','Maintenance ends');
            await wait(() => document.getElementById('studio-maintenance')?.open && document.getElementById('maintenance-state')?.value === 'recorded');
            await page.evaluate(() => document.getElementById('studio-renewal-domain').closest('details').open = true);
            await set('#studio-renewal-domain',await page.evaluate(() => calendar(5)));
            await set('#studio-fee-domain','12.34'); await select('#studio-currency-domain','EUR');
            await set('#maintenance-fee','25.50'); await set('#maintenance-included','Synthetic backups');
            await set('#maintenance-end',await page.evaluate(() => calendar(10)));
            await page.click('button[onclick="saveProject()"]');
            await wait(() => document.getElementById('project-modal').classList.contains('hidden'));
            await clickTask('alpha','Maintenance ends');
            await wait(() => document.getElementById('maintenance-fee')?.value === '25.50');
            assert.equal(await readValue('#studio-fee-domain'),'12.34');
            assert.equal(await readValue('#maintenance-included'),'Synthetic backups');
            assert.equal(await page.evaluate(() => records.alpha.studio.accounts.domain.renewalFeeMinor),1234);
            assert.equal(await page.evaluate(() => JSON.stringify(records.beta)),betaBefore);
            assert.equal(await page.evaluate(() => records.alpha.settlement.total),10000);
            // Invalid fee must preserve the fixture and leave the modal open.
            await set('#maintenance-fee','-1'); await page.click('button[onclick="saveProject()"]');
            await dialog('CHECK MAINTENANCE');
            assert.equal(await page.evaluate(() => records.alpha.studio.maintenance.feeMinor),2550);
            await close(true);
            await clickTask('alpha','Second synthetic request');
            await wait(() => document.getElementById('support-field-title')?.value === 'Second synthetic request');
            await page.evaluate(() => {deny=true;});
            await set('#support-field-title','Denied change'); await buttonByText('Save request');
            await wait(() => document.getElementById('studio-support').innerText.includes('Save not confirmed'));
            assert.ok((await page.evaluate(() => Object.values(records.alpha.supportRequests).map(record=>record.title))).includes('Second synthetic request'));
            await close(true);
            await page.evaluate(() => { deny = false; });
            await clickTask('alpha', 'Awaiting approval');
            await wait(() => document.activeElement?.id === 'p_design-title');
            assert.equal(await page.$eval('#p_design-title', el => el.closest('section').querySelector('details').open), true);
            await page.click('#tab-btn-overview');
            assert.equal(await readValue('#p-delivery-on'), today);
            const nextDate = await page.evaluate(() => calendar(6));
            await set('#p-delivery-on', nextDate);
            await page.click(pricingButton);
            await dialog('SAVE PROJECT FIRST');
            assert.equal(await page.evaluate(() => handoffs.length), 0);
            const overview = await page.evaluate(() => {
                const form = document.getElementById('project-form');
                const fields = ['p-delivery-on', 'tab-btn-overview', 'tab-btn-studio', 'p-delete-btn'];
                return { overflow: form.scrollWidth - form.clientWidth, inside: fields.every(id => {
                    const rect = document.getElementById(id).getBoundingClientRect();
                    return rect.width > 0 && rect.left >= -1 && rect.right <= innerWidth + 1;
                }) };
            });
            assert.ok(overview.overflow <= 1 && overview.inside, JSON.stringify(overview));
            await page.evaluate(() => { records.alpha.studio.notes = 'Parallel edit'; });
            await page.click(saveProjectButton);
            await hidden();
            assert.deepEqual(await page.evaluate(() => [records.alpha.dueDate, records.alpha.studio.notes,
                records.alpha.studio.goals, records.alpha.done, records.alpha.todo]),
                [nextDate, 'Parallel edit', 'Legacy scope', 'Legacy work', 'Legacy task']);
            await show('week');
            await jump(nextDate);
            assert.equal(await count(), 1);
            await clickTask('alpha', 'Review project delivery');
            await wait(() => document.activeElement?.id === 'p_deploy-title');
            assert.equal(await readValue('#p-delivery-on'), nextDate);
            await page.click('#tab-btn-overview');
            await set('#p-delivery-on', '');
            await page.click(saveProjectButton);
            await hidden();
            assert.equal(await count(), 0);
            assert.deepEqual(await page.evaluate(() => [records.alpha.dueDate, records.alpha.deliveryDate]), [null, null]);
            await show('list');
            await page.evaluate(() => { records.alpha.studio.handover.billing = false; emit(); });
            await clickTask('alpha', 'Billing and renewal responsibilities');
            await wait(() => document.activeElement?.id === 'handover-billing');
            await page.click(pricingButton);
            await hidden();
            assert.deepEqual(await page.evaluate(() => [handoffs.length, handoffs[0].projectId, pricingContextProjectId,
                'studio' in handoffs[0], 'supportRequests' in handoffs[0]]), [1, 'alpha', 'alpha', false, false]);
            assert.equal(await page.evaluate(() => JSON.stringify(records.beta)), betaBefore);
            await page.evaluate(() => { denyRead = true; });
            await clickTask('beta', 'Beta issue');
            await dialog('PROJECT UNAVAILABLE');
            await hidden();
            assert.deepEqual(await page.evaluate(() => [editingProjectId, pricingContextProjectId, currentProjectData,
                document.getElementById('studio-notes').value, document.getElementById('btn-doc-quote').onclick]), [null, null, null, '', null]);
            await page.evaluate(() => { denyRead = false; });
            console.log(width + 'px: compiled admin, draft guards, review, handover, delivery reschedule and clear, pricing handoff and denied read passed');
            const fits = async selector => {
                const overflow = await page.$eval(selector, el => el.scrollWidth - el.clientWidth);
                assert.ok(overflow <= 1, selector + ' overflows by ' + overflow);
            };
            await page.click('#project-reminders');
            assert.equal(await readValue('[data-daily-date]'), 'reminders');
            assert.ok((await list()).some(item => item.text.includes('overdue payment')));
            assert.ok(!(await list()).some(item => item.text.includes('Maintenance ends')));
            await select('[data-daily-date]', 'all');
            await page.click('button[onclick="openProjectModal()"]');
            await wait(() => document.getElementById('manual-client')?.options.length === 3);
            await select('#manual-client', 'client:fixture');
            await select('#manual-currency', 'EUR');
            await select('#manual-template', 'landing');
            await set('#p-name', 'Manual fixture');
            await set('#p-delivery-on', await page.evaluate(() => calendar(-1)));
            await fits('#project-identity');
            await page.click('#tab-btn-studio');
            await page.click('#studio-launch summary');
            await page.click('#launch-mobile');
            await fits('#studio-launch');
            await page.click(saveProjectButton);
            await hidden();
            const id = await page.evaluate(() => Object.keys(records).find(k => records[k].projectName === 'Manual fixture'));
            assert.ok(id);
            await clickTask(id, 'Review project delivery');
            await wait(() => document.activeElement?.id === 'p_deploy-title');
            assert.equal(await readValue('#p-client'), 'Test studio');
            assert.equal(await page.$eval('#launch-mobile', el => el.checked), true);
            assert.match(await readValue('#studio-brief'), /Primary offer/);
            await page.click('#tab-btn-documents');
            await page.click('[data-backup]');
            await wait(() => document.querySelector('[data-versions] button'));
            await fits('#project-backups');
            await page.click('#tab-btn-studio');
            await set('#studio-notes', 'Changed after backup');
            await page.click(saveProjectButton);
            await hidden();
            await clickTask(id, 'Review project delivery');
            await wait(() => document.getElementById('studio-notes').value === 'Changed after backup');
            await page.click('#tab-btn-documents');
            await page.click('[data-list-backups]');
            await wait(() => document.querySelector('[data-versions] button'));
            await page.click('[data-versions] button');
            await dialog('RESTORE BACKUP');
            await wait(() => currentProjectData?.operationLog?.at(-1)?.type === 'recover');
            assert.equal(await readValue('#studio-notes'), '');
            await page.click('#tab-btn-studio');
            await set('#studio-notes', 'My unsaved edit');
            await page.evaluate(id => { records[id].studio.notes = 'Saved elsewhere'; }, id);
            await page.click(saveProjectButton);
            await dialog('PROJECT CHANGED');
            assert.equal(await page.evaluate(id => records[id].studio.notes, id), 'Saved elsewhere');
            await close(true);
            await clickTask('alpha', 'overdue payment');
            await wait(() => document.getElementById('payment-add'));
            await set('#payment-add', '25.00');
            await select('#payment-kind', 'interim');
            await page.click('#project-settlement > button');
            await wait(() => records.alpha.settlement.received === 2500);
            await set('#cost-amount', '7.50');
            await page.click('[data-add-cost]');
            await wait(() => records.alpha.expenses?.version === 1);
            await fits('#project-settlement');
            await fits('#project-costs');
            assert.equal(await page.evaluate(() => projectMargin(currentProjectData).cash), 1750);
            await close();
            await clickTask('alpha', 'overdue payment');
            await wait(() => document.querySelector('[data-payments]')?.innerText.includes('interim'));
            assert.match(await page.$eval('[data-expenses]', el => el.innerText), /Domain/);
            await page.click('#tab-btn-timeline');
            await fits('#project-timeline');
            const history = await page.$eval('#project-timeline', el => el.innerText);
            assert.match(history, /Recorded interim/);
            assert.match(history, /Cost · Domain/);
            assert.match(history, /Support reopened/);
            await close();
            await clickTask(id, 'Review project delivery');
            await wait(() => document.activeElement?.id === 'p_deploy-title');
            await page.click('#p-delete-btn');
            await dialog('MOVE TO TRASH');
            await hidden();
            assert.ok(!(await list()).some(item => item.id === id));
            await page.click('#project-trash summary');
            await page.click('#project-trash button');
            await dialog('RESTORE PROJECT');
            await wait(() => document.getElementById('project-trash').hidden);
            assert.ok((await list()).some(item => item.id === id));
            assert.equal(await page.evaluate(id => records[id].clientId, id), 'fixture');
            assert.equal(await page.evaluate(() => JSON.stringify(records.beta)), betaBefore);
            console.log(width + 'px: reminders, explicit client, template, launch checks, conflict, backups, payments, costs, timeline and trash restore passed');
            const layout = await page.evaluate(() => {
                const panel=document.getElementById('project-daily-work'), rect=panel.getBoundingClientRect();
                return {width:innerWidth, left:rect.left, right:rect.right, overflow:panel.scrollWidth-panel.clientWidth};
            });
            assert.ok(layout.left >= -1 && layout.right <= width+1 && layout.overflow <= 1, JSON.stringify(layout));
            await show('month');
            await page.evaluate(() => openProjectModal('alpha', null, 'studio', 'support', 'same'));
            await wait(() => document.getElementById('support-field-title')?.value === 'Alpha issue');
            await page.evaluate(() => stopWithError());
            await hidden();
            assert.equal(await page.$('#support-field-title'), null);
            assert.equal(await readValue('#studio-notes'), '');
            assert.equal(await page.evaluate(() => currentProjectData), null);
            assert.equal(await count(), 0);
            assert.equal(await page.$$eval('[data-calendar-day]', nodes => nodes.length), 0);
            assert.doesNotMatch(await page.$eval('#project-daily-work', node => node.textContent), /fixture|Synthetic QA/);
            assert.match(await page.$eval('[data-daily-count]', node => node.textContent), /unavailable/);
            assert.deepEqual(errors,[]);
            assert.equal(await page.evaluate(() => subscriptions),1);
            console.log(width+'px: queue order, filters, exact links, fixture isolation, renewal/maintenance persistence, multi-ticket resolve/reopen, validation and denied write passed');
            await page.close();
        }
    } finally { if(browser) await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
