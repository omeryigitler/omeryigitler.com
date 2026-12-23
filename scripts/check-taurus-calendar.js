// Opt in after building both sites. Pass the Startpage checkout as argv[2].
// Use --layout for the Agency navigation, project filters and Pricing checks only.
// All requests are intercepted. No external URL, account or database is used.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const chromium = require('@sparticuz/chromium');
const puppeteer = require('puppeteer-core');
const root = path.resolve(__dirname, '..');
const start = path.resolve(process.argv[2]);
const shell = 'https://start.fixture.invalid', site = 'https://studio.fixture.invalid';
const local = file => fs.readFileSync(file, 'utf8')
  .replaceAll('https://start.omeryigitler.com', shell).replaceAll('https://omeryigitler.com', site);
const asset = file => local(path.join(root, 'dist', file));
const markup = local(path.join(root, 'server-generated/admin.html'))
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<img\b[^>]*>/gi, '');
const data = `
const firebase = { firestore:{ FieldValue:{serverTimestamp:()=>1} } };
const records = { a:{name:'Alpha',status:'active',currency:'EUR',dueDate:'2028-02-28',
  studio:{accounts:{domain:{owner:'client',renewal:'2028-02-28'}},maintenance:{state:'recorded',endsOn:'2028-03-01'}}},
  b:{name:'Beta',status:'active',currency:'EUR',dueDate:'2028-04-04'} };
const snapshot = id => ({id,exists:true,data:()=>structuredClone(records[id])});
let subscription;
const emit = () => subscription?.(Object.keys(records).map(snapshot));
db = {collection(name) {
  if(name !== 'projects') throw Error('Unexpected collection');
  return { onSnapshot(fn){ subscription=fn;queueMicrotask(emit);return ()=>{subscription=null}; },
    doc(id){return {id,get:async()=>snapshot(id)}} };
},runTransaction: async fn => fn({ get: ref=>snapshot(ref.id),update:(ref,patch)=>{
  Object.assign(records[ref.id],structuredClone(patch));emit();
} }) };
`;
const dialog = 'dialog[open][aria-label="Select date"]';
async function fixture(page) {
  await page.setRequestInterception(true);
  page.on('request', async request => {
    const {origin, pathname, searchParams} = new URL(request.url());
    const send = (body, contentType = 'text/html') => request.respond({status:200, body, contentType,
      headers: {'Access-Control-Allow-Origin':shell, 'Access-Control-Allow-Credentials':'true'}});
    if (origin === shell && pathname.startsWith('/_next/static/')) {
      const file = path.join(start, '.next', pathname.slice(7));
      if (fs.existsSync(file)) return send(local(file), pathname.endsWith('.css')?'text/css':'text/javascript');
    }
    if (origin === shell && pathname === '/taurus-mark.svg')
      return send(local(path.join(start,'public',pathname)),'image/svg+xml');
    if (origin === shell && ['/', '/appointments'].includes(pathname))
      return send(local(path.join(start,'.next/server/app',pathname === '/'?'index.html':'appointments.html')));
    if (origin === site && pathname === '/workspace.html') return send(markup);
    if (origin === site && pathname === '/tools/pricing/index.html') return send(asset(pathname));
    if (origin === site && /^\/tools\/pricing\/assets\/[\w-]+\.(css|js)$/.test(pathname))
      return send(asset(pathname), pathname.endsWith('.css')?'text/css':'text/javascript');
    if (origin === site && pathname === '/api/agent' && searchParams.get('action') === 'studio-pricing-config')
      return send(JSON.stringify({ok:true,...require('../lib/studio-leads').defaultSettings()}),'application/json');
    if (origin === site && pathname === '/api/agent')
      return send('{"ok":false,"error":"Offline layout fixture"}', 'application/json');
    if (origin === site && /^\/assets\/css\/[\w-]+\.css$/.test(pathname)) return send(asset(pathname),'text/css');
    if (origin === site && ['/', '/projects.html'].includes(pathname)) {
      const logo = asset(pathname === '/'?'index.html':'projects.html').match(/<a [^>]+class="brand logo-container"[^>]*>/)[0];
      return send(logo + 'Logo</a><script>' + asset('assets/js/logo-navigation.js') + '</script>');
    }
    if ([site,shell].includes(origin) && pathname.startsWith('/api/'))
      return send('{"ok":true,"appointments":[],"canEdit":false}', 'application/json');
    return request.abort();
  });
}

async function checkLayout(page, frame, width) {
  const top = async (target, selector) => Math.round((await (await target.waitForSelector(selector,{visible:true})).boundingBox()).y);
  const header = await page.$eval('#agency-title', el=>el.closest('header').getBoundingClientRect().height);
  const firstCard = await top(frame,'[data-agency-card]');
  assert.ok(header <= 65 && firstCard <= (width===390 ? 325 : 235), JSON.stringify({header,firstCard}));
  const filters = '[data-queue-toggle]';
  const count = () => frame.$$eval('[data-agency-card]', cards=>cards.length);
  assert.equal(await frame.$eval('#project-queues', el=>el.hidden),true);
  await frame.click(filters);
  assert.equal(await frame.$$eval('#project-queues button', buttons=>buttons.length),19);
  assert.equal(await frame.evaluate(()=>document.activeElement.dataset.queue),'all');
  await page.keyboard.press('Escape');
  assert.equal(await frame.evaluate(()=>document.activeElement.matches('[data-queue-toggle]')),true);
  await frame.click(filters);
  await frame.click('[data-queue="maintenance-none"]');
  assert.equal(await count(),1);
  assert.match(await frame.$eval(filters,b=>b.innerText),/No maintenance recorded\s*\(1\)/);
  await frame.evaluate(()=>{records.c={name:'Closed',status:'completed'};emit();});
  await frame.click('#filter-all-projects');
  assert.equal(await count(),2);
  assert.equal(await frame.$eval('#project-queues', el=>el.hidden),true);
  assert.ok(await frame.$eval('[data-agency-toolbar]',el=>el.scrollWidth<=el.clientWidth+1));
  await frame.click(filters);
  await frame.click('[data-queue="all"]');
  assert.equal(await count(),3);
  await frame.click('[data-daily-summary]');
  await frame.waitForSelector('#project-daily-work[open]');
  await page.evaluate(()=>[...document.querySelectorAll('nav button')].find(b=>b.innerText==='Pricing').click());
  const pricing = await page.waitForFrame(f=>f.url().startsWith(site+'/tools/pricing/'));
  const panel = await top(pricing,'body.plugin-agency main h2');
  assert.equal(await page.$eval('#agency-title',el=>el.closest('header').getBoundingClientRect().height),header);
  assert.ok(panel<=225, JSON.stringify({width,panel}));
  assert.equal(await pricing.$$eval('nav button:not([data-language-switcher] button)',bs=>bs.length),6);
  assert.ok(await pricing.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await pricing.click('nav button[aria-current="page"]');
  await pricing.evaluate(()=>[...document.querySelectorAll('nav button')].find(b=>b.innerText==='Settings').click());
  await pricing.waitForFunction(()=>document.querySelector('nav [aria-current]')?.innerText==='Settings');
  assert.ok(await pricing.$eval('nav [aria-current]',b=>b.getBoundingClientRect().right<=innerWidth));
  // Verify the shared shell independently of module data and authentication.
  const sections = await page.$$eval('nav[aria-label="Agency sections"] button', buttons=>buttons.map(b=>b.innerText));
  for (const section of sections) {
    await page.evaluate(title=>[...document.querySelectorAll('nav[aria-label="Agency sections"] button')]
      .find(b=>b.innerText===title).click(),section);
    await page.waitForFunction(title=>{
      const current=document.querySelector('nav[aria-label="Agency sections"] [aria-current]');
      const box=current?.getBoundingClientRect();
      return current?.innerText===title && document.querySelector('#agency-title')?.innerText===title &&
        box.left>=0 && box.right<=innerWidth;
    },{},section);
    assert.equal(await page.$eval('#agency-title',el=>el.closest('header').getBoundingClientRect().height),header,section);
  }
  await page.click('[aria-label="Close agency workspace"]');
  await page.waitForSelector('#agency-title',{hidden:true});
  console.log({width,header,firstCard,pricingHeading:panel,sections:sections.length});
}

async function check(browser,width,layout) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(5800);
  const height = width===390 ? 844 : 640;
  await page.setViewport({width,height:width===390?height:460});
  await fixture(page);
  await page.goto(shell + '/#agency/projects');
  const frame = await page.waitForFrame(f => f.url().startsWith(site + '/workspace.html'));
  await frame.waitForSelector('#p-delivery-on');
  for (const name of ['system-modals','workspace-controls','admin-app','workspace-dates','start-agency-bridge'])
    await frame.addScriptTag({ content: asset('assets/js/' + name + '.js') + (name==='admin-app'?'\n'+data:'') });
  await frame.evaluate(() => window.dispatchEvent(new Event('taurus:admin-ready')));
  await frame.waitForSelector('[data-calendar-jump] + .taurus-date-trigger');
  const nav = await page.evaluate(() => {
    const nav = document.querySelector('nav[aria-label="Agency sections"]');
    const box = innerWidth < 700 ? nav : nav.parentElement;
    const field = innerWidth < 700 ? 'scrollLeft' : 'scrollTop';
    box[field] = 100;
    const offset = box[field];
    box[field] = 0;
    return [getComputedStyle(box).scrollbarWidth, offset];
  });
  assert.equal(nav[0], 'none');
  assert.ok(nav[1] > 0, 'Navigation must still scroll');
  if (width!==390) await page.setViewport({width,height});
  if (layout) {
    await checkLayout(page,frame,width);
    assert.deepEqual(errors,[]);
    await page.close();
    return;
  }
  const open = async id => {
    await frame.evaluate(id => openProjectModal(id), id);
    await frame.waitForSelector('#p-delivery-on + .taurus-date-trigger',{visible:true});
  };
  const pick = async selector => {
    await frame.click(selector + ' + .taurus-date-trigger');
    await page.waitForSelector(dialog,{visible:true});
    const layout = await page.$eval(dialog, el => {
      const r=el.getBoundingClientRect();
      return [r.left>=0, r.right<=innerWidth, r.height<=innerHeight, el.scrollWidth<=el.clientWidth+1];
    });
    assert.ok(layout.every(Boolean),JSON.stringify(layout));
  };
  const press = async text => {
    const button = (await page.$$(dialog + ' button'));
    for (const el of button) if (await el.evaluate((e,t)=>e.innerText===t||e.getAttribute('aria-label')===t,text)) return el.click();
    throw Error('No calendar control ' + text);
  };
  const finish = async action => {
    if (action === 'Escape') await page.keyboard.press('Escape');
    else await press(action);
    await page.waitForSelector(dialog, { hidden:true });
    await frame.waitForFunction(()=> !document.querySelector('.taurus-date-trigger[aria-expanded=true]'));
  };
  const field = selector => frame.$eval(selector, el=>el.value);
  const close = async () => {
    await frame.click('[aria-label="Close project"]');
    await frame.waitForSelector('#project-modal.hidden');
  };
  await open('a');
  const delivery = '#p-delivery-on';
  assert.match(await frame.$eval(delivery + ' + button', b=>b.innerText),/28 Feb 2028/);
  await pick(delivery);
  await press('Next year'); await press('Previous year'); await press('29 Feb 2028');
  await finish('Escape');
  assert.equal(await field(delivery),'2028-02-28');
  await pick(delivery);
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter');
  await finish('Done');
  assert.equal(await field(delivery),'2028-02-29');
  await frame.click('#tab-btn-studio');
  await frame.evaluate(()=> document.querySelector('#studio-renewal-domain').closest('details').open = true);
  await pick('#studio-renewal-domain');
  await press('Next month'); await press('1 Mar 2028'); await finish('Done');
  await frame.evaluate(()=>document.querySelector('#studio-maintenance').open=true);
  await pick('#maintenance-end');
  await press('2 Mar 2028'); await finish('Done');
  await frame.click('button[onclick="saveProject()"]');
  await frame.waitForSelector('#project-modal.hidden');
  await open('b');
  assert.equal(await field(delivery),'2028-04-04');
  await close();
  await open('a');
  assert.equal(await field(delivery),'2028-02-29');
  assert.equal(await field('#studio-renewal-domain'),'2028-03-01');
  assert.equal(await field('#maintenance-end'),'2028-03-02');
  await frame.click('#tab-btn-financials');
  await pick('#cost-date');
  assert.ok(await page.$eval(dialog+' [aria-label="Next month"]',el=>el.disabled));
  await finish('Escape');
  assert.equal(await frame.evaluate(()=>[...document.querySelectorAll('input[type=date]')].every(e =>
    e.classList.contains('taurus-date-source') && e.nextElementSibling?.classList.contains('taurus-date-trigger'))), true);
  await frame.click('#tab-btn-overview');
  await pick(delivery); await finish('Clear');
  assert.equal(await field(delivery),'');
  await frame.click('button[onclick="saveProject()"]');
  await frame.waitForSelector('#project-modal.hidden');
  assert.equal(await frame.evaluate(()=>records.a.dueDate),null);
  await frame.click('[data-daily-summary]');
  await frame.click('[data-work-view="month"]');
  await pick('[data-calendar-jump]');
  await press('Next month'); await press('12'); await finish('Done');
  assert.match(await field('[data-calendar-jump]'),/-12$/);
  assert.equal(await frame.$eval('[data-calendar-jump] + button', el => el.innerText.startsWith('12 ')),true);
  assert.deepEqual(errors,[]);
  console.log(width+'px: connected shells, hidden scrollbars, keyboard, leap day, cancellation, clearing, range, renewal, maintenance, reopen, isolation and date jump passed');
  await page.goto(shell + '/appointments');
  await page.waitForFunction(()=>document.body.innerText.includes('No appointments to display.'));
  await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.innerText.includes('New appointment')).click());
  await page.waitForSelector('#appointment-editor button[aria-haspopup=dialog]');
  await page.click('#appointment-editor button[aria-haspopup=dialog]');
  await page.waitForSelector('dialog[open] [aria-current=date]');
  assert.equal(await page.$eval('dialog[open] [aria-label="Previous month"]',el=>el.disabled),true);
  await page.keyboard.press('Escape');
  await page.goto(shell + '/?focus=agent');
  await page.waitForFunction(()=>document.activeElement?.value==='@ ' && document.querySelector('.centerSearchForm')?.dataset.commandMode==='agent');
  for(const path of ['/','/projects.html']){
    await page.goto(site+path);
    await Promise.all([page.waitForNavigation(), page.click('.logo-container',{count:3})]);
    assert.equal(page.url(),shell+'/');
  }
  assert.deepEqual(errors,[]);
  console.log(width+'px: appointment limits, Agent entry and triple click on both logos passed');
  await page.close();
}

(async () => {
  const browser = await puppeteer.launch({headless:true, executablePath:await chromium.executablePath(),
    args: [...chromium.args,'--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server']});
  try {
    console.log(await browser.version());
    for (const width of [1440,390]) await check(browser,width,process.argv.includes('--layout'));
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
