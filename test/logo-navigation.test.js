const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function header(href) {
  const events = {}, visits = [], timers = new Map();
  let next = 0, scrolls = 0;
  const logo = { href, getAttribute: () => href, addEventListener: (name,fn) => events[name] = fn, style: {}, contains: node => node === logo };
  vm.runInNewContext(fs.readFileSync('public/assets/js/logo-navigation.js', 'utf8'), {
    document: { querySelector: () => logo, addEventListener: (name,fn) => events[name] = fn },
    window: { scrollTo: () => scrolls++, addEventListener: (name,fn) => events[name] = fn },
    location: { assign: url => visits.push(url) },
    setTimeout: fn => { timers.set(++next, fn); return next; }, clearTimeout: id => timers.delete(id)
  });
  return { visits, scrolls: () => scrolls, expire: () => [...timers.values()].forEach(fn => fn()),
    click: (props = {}) => events.click({ button:0, preventDefault() {}, ...props }), outside: () => events.pointerdown({target:{}}) };
}

test('both headers open Startpage once on a triple tap, without an intermediate redirect', () => {
  for (const [page, href] of [['index', '#'], ['projects', '/']]) {
    const html = fs.readFileSync('src/pages/' + page + '.html', 'utf8');
    assert.match(html, /src="\/assets\/js\/logo-navigation\.js"/);
    const h = header(href);
    h.click(); h.click();
    assert.deepEqual(h.visits, []);
    h.click(); h.expire();
    assert.deepEqual(h.visits, ['https://start.omeryigitler.com/']);
  }
});

test('single taps preserve the original destination and modified clicks stay native', () => {
  const home = header('#');
  home.click(); home.expire();
  assert.equal(home.scrolls(), 1);
  assert.deepEqual(home.visits, []);
  const archive = header('/');
  archive.click(); archive.expire();
  archive.click({ metaKey:true, preventDefault:assert.fail }); archive.expire();
  archive.click(); archive.click(); archive.outside(); archive.click(); archive.expire();
  assert.deepEqual(archive.visits, ['/','/']);
});

test('old entry URLs redirect, and the authenticated Agency workspace is still the only private HTML source', () => {
  const { redirects, rewrites } = require('../vercel.json');
  for (const from of ['/admin', '/admin.html', '/agent.html']) {
    const url = new URL(redirects.find(rule => rule.source === from).destination);
    assert.equal(url.origin, 'https://start.omeryigitler.com');
    if (from === '/agent.html') assert.equal(url.searchParams.get('focus'), 'agent');
    else assert.equal(url.hash, '#agency/overview');
  }
  assert.equal(rewrites.find(rule => rule.source === '/workspace.html').destination, '/api/gateway?action=workspace_page');
  const html = fs.readFileSync('src/pages/admin.html','utf8');
  assert.match(html, /workspace-dates\.js/);
  assert.doesNotMatch(html, /admin-agent\.js/);
});
