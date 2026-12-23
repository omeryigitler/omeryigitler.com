// Opt-in real Chromium check. Run build:admin and build:css first.
// All admin UI source is real; persistence and authentication are an isolated
// two-project in-memory fixture, never Firebase, Startpage, or production API.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const chromium = require('@sparticuz/chromium');
const puppeteer = require('puppeteer-core');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const css = ['styles', 'admin', 'start-agency-embed', 'workspace-controls']
    .map(name => read('public/assets/css/' + name + '.css')).join('\n');
const html = read('src/pages/admin.html').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<link\b[^>]*>/gi, '').replace(/<img\b[^>]*>/gi, '')
    .replace('</head>', '<style>' + css + '</style></head>');
const source = ['search', 'collection-ui', 'workflow', 'project-roadmap', 'project-calendar', 'projects', 'project-onboarding',
    'project-settlement', 'project-maintenance', 'project-support', 'project-modal']
    .map(name => read('src/admin/' + name + '.js')).join('\n');
const moneyFunction = read('src/admin/state-and-pricing.js').split('        function formatAdminMoney(')[1].split('        function calculateBreakdownFromRequest(')[0];
const fixture = `
let activeTab = 'projects', projectsUnsubscribe = null, editingProjectId = null, pricingContextProjectId = null, pricingContextMessageId = null;
const lucide = { createIcons() {} };
const firebase = { firestore: { FieldValue: { serverTimestamp: () => 'synthetic-timestamp' } } };
const alerts = [];
const systemAlert = (...args) => alerts.push(args);
const systemConfirm = async () => true;
function formatAdminMoney(${moneyFunction}
const calendar = offset => { const date = new Date(); date.setDate(date.getDate() + offset);
    return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-'); };
const allDone = { access: true, billing: true, delivery: true, signoff: true };
const account = { owner: 'client', managementOwner: 'studio', renewalOwner: 'studio', deliveryStatus: 'handed-over' };
const ticketInput = { status: 'open', title: 'Alpha issue', priority: 'urgent', category: 'bug', responsible: 'studio',
    assignee: 'Synthetic QA', followUpOn: calendar(-1), description: '', nextAction: 'Investigate', resolutionNote: '' };
const at = new Date().toISOString();
const records = {
    alpha: { name: 'Alpha fixture', status: 'active', dueDate: calendar(0), currency: 'EUR', settlement: { currency:'EUR', total:10000, received:0, deposit:0, signedOn:'', dueOn:calendar(-1) },
        roadmap: { p_design: { review: { status:'pending' } } },
        studio: { handover: allDone, accounts: { domain: { ...account, renewal: calendar(0) } },
            maintenance: { state:'recorded', startsOn:calendar(-40), endsOn:calendar(2), responsibleParty:'studio', currency:'EUR', feeMinor:1000 } },
        supportRequests: changeSupportRequests({}, 'same', 0, ticketInput, at).records },
    beta: { name:'Beta fixture', status:'completed', currency:'EUR',
        studio: { handover: allDone, accounts: { github:{ ...account, renewal:calendar(3) } },
            maintenance: { supportStatus:'waiting-client', supportDueOn:calendar(-2) } },
        supportRequests: changeSupportRequests({}, 'same', 0, {...ticketInput,title:'Beta issue', priority:'normal', followUpOn:calendar(1)}, at).records }
};
let reads=0, writes=0, subscriptions=0, deny=false, listener=null, stopWithError=null;
const snapshot = id => ({ id, exists: Object.hasOwn(records,id), data: () => structuredClone(records[id]) });
const emit = () => listener?.(Object.keys(records).map(snapshot));
const apply = (id, patch) => { if (deny || !Object.hasOwn(records,id)) throw Error('permission-denied');
    records[id] = {...records[id], ...structuredClone(patch)}; writes++; emit(); };
const db = {
    collection(name) { if (name !== 'projects') throw Error('Unexpected collection: '+name);
        return { onSnapshot(fn, onError) { subscriptions++; listener=fn; stopWithError=onError; queueMicrotask(emit); return () => {listener=null;}; },
            doc(id) { return { id, get: async () => {reads++; return snapshot(id);}, update: async patch => apply(id,patch) }; } };
    },
    async runTransaction(fn) { const result = await fn({get: async ref => snapshot(ref.id), update: (ref,patch) => apply(ref.id,patch)}); return result; }
};
document.documentElement.classList.add('start-agency-embed');
document.querySelectorAll('[id^="view-"]').forEach(el => el.classList.toggle('hidden', el.id !== 'view-projects'));
loadProjects();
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
            const errors = [];
            page.on('pageerror', err => errors.push(err.message));
            page.on('console', message => { if (message.type() === 'error' && !/Content Security Policy|favicon.ico|Failed to load resource/.test(message.text())) errors.push(message.text()); });
            await page.setViewport({ width, height: 900 });
            await page.setRequestInterception(true);
            page.on('request', request => request.url() === url ? request.continue() : request.abort());
            await page.goto(url);
            await page.addScriptTag({ content: read('public/assets/js/workspace-controls.js') });
            // Classic script function declarations are hoisted; fixture is
            // appended so actual handlers are present before the listener starts.
            await page.addScriptTag({ content: source + '\n' + fixture });
            const wait = predicate => page.waitForFunction(predicate, { timeout: 5000 });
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
            const close = async () => { await page.evaluate(() => closeProjectModal()); await wait(() => document.getElementById('project-modal').classList.contains('hidden')); };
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
            await wait(() => alerts.some(alert => alert[0] === 'CHECK MAINTENANCE'));
            assert.equal(await page.evaluate(() => records.alpha.studio.maintenance.feeMinor),2550);
            await close();
            await clickTask('alpha','Second synthetic request');
            await wait(() => document.getElementById('support-field-title')?.value === 'Second synthetic request');
            await page.evaluate(() => {deny=true;});
            await set('#support-field-title','Denied change'); await buttonByText('Save request');
            await wait(() => document.getElementById('studio-support').innerText.includes('Save not confirmed'));
            assert.ok((await page.evaluate(() => Object.values(records.alpha.supportRequests).map(record=>record.title))).includes('Second synthetic request'));
            await close();
            const layout = await page.evaluate(() => {
                const panel=document.getElementById('project-daily-work'), rect=panel.getBoundingClientRect();
                return {width:innerWidth, left:rect.left, right:rect.right, overflow:panel.scrollWidth-panel.clientWidth};
            });
            assert.ok(layout.left >= -1 && layout.right <= width+1 && layout.overflow <= 1, JSON.stringify(layout));
            await show('month');
            await page.evaluate(() => stopWithError());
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
