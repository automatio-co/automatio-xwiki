/**
 * Installs the extension in a real XWiki by its Extension Manager and works it in a browser, with a stand-in for automatio.ai.
 *     XWIKI=http://localhost:8080 node tests/xwiki.mjs      see .github/workflows/test.yml for how the server starts
 */
import assert from 'node:assert/strict';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import http from 'node:http';
import {join} from 'node:path';
import {chromium} from 'playwright';

const BASE = process.env.XWIKI ?? 'http://localhost:8080';
const BIN = `${BASE}/xwiki/bin`;
const OUT = join(import.meta.dirname, '..', 'out');
mkdirSync(OUT, {recursive: true});
const ANSWER = readFileSync(join(import.meta.dirname, 'answer.md'), 'utf8');

const calls = [];
const looks = {};
http.createServer(async (request, response) => {
  let text = '';
  for await (const part of request) text += part;
  const path = request.url.replace('/api/v1', '');
  const send = (code, body) => response.writeHead(code, {'content-type': 'application/json'}).end(JSON.stringify(body));
  calls.push({method: request.method, path, agent: request.headers['user-agent'], body: text ? JSON.parse(text) : undefined});
  if (request.headers.authorization !== 'Bearer test-key') return send(401, {error: 'This API key is not valid.'});
  if (path === '/agent') {
    const {goal} = JSON.parse(text);
    if (goal.startsWith('broke')) return send(402, {error: 'No credits left.', remedy: {action: 'Add credits at automatio.ai.'}});
    return send(200, {jobId: goal.startsWith('ask back') ? 'job-back' : goal.startsWith('Which') ? 'job-nice' : 'job-good'});
  }
  const job = path.split('/').at(-1);
  looks[job] = (looks[job] ?? 0) + 1;
  if (job === 'job-back') return send(200, {status: 'awaiting_input'});
  send(200, looks[job] < 2 ? {status: 'running'} : {status: 'completed', result: job === 'job-nice' ? ANSWER.split('Words that')[0].trim() : ANSWER});
}).listen(8766, '127.0.0.1');

// People and pages, by the REST service of XWiki
const token = {};
async function rest(user, path, {method = 'GET', form, xml, accept = 'application/json'} = {}) {
  const headers = {accept, authorization: `Basic ${Buffer.from(user).toString('base64')}`, ...(token[user] && {'XWiki-Form-Token': token[user]})};
  if (form) headers['content-type'] = 'application/x-www-form-urlencoded';
  if (xml) headers['content-type'] = 'application/xml';
  const response = await fetch(`${BASE}/xwiki/rest${path}`, {method, headers, body: form ? new URLSearchParams(form) : xml});
  token[user] = response.headers.get('XWiki-Form-Token') ?? token[user];
  const text = await response.text();
  assert.ok(response.ok, `${method} ${path} ${response.status} ${text.slice(0, 300)}`);
  return accept.includes('json') && text ? JSON.parse(text) : text;
}
const ADMIN = 'Admin:admin';
const at = (space, name) => `/wikis/xwiki/spaces/${space}/pages/${name}`;
const page = (space, name, title, content) => rest(ADMIN, at(space, name), {method: 'PUT', xml: `<page xmlns="http://www.xwiki.org"><title>${title}</title><syntax>xwiki/2.1</syntax><content>${content}</content></page>`});
const object = (space, name, className, values) => rest(ADMIN, `${at(space, name)}/objects`, {method: 'POST', form: {className, ...Object.fromEntries(Object.entries(values).map(([k, v]) => [`property#${k}`, v]))}});

const browser = await chromium.launch();
const problems = [];
let tab;
let shots = 0;
async function enter(name, password) {
  const context = await browser.newContext({viewport: {width: 1280, height: 860}});
  tab = await context.newPage();
  tab.on('pageerror', (error) => problems.push(error.message));
  tab.on('response', async (reply) => { if (reply.url().includes('/Automatio/Service') && !(reply.headers()['content-type'] ?? '').includes('json')) console.log('NOT JSON', reply.status(), (await reply.text().catch(() => "")).replace(/<style[^]*?<\/style>|<script[^]*?<\/script>|<[^>]+>|\s+/g, ' ').slice(0, 1500)); });
  tab.setDefaultTimeout(30_000);
  if (name) {
    await tab.goto(`${BIN}/login/XWiki/XWikiLogin`);
    await tab.fill('#j_username', name);
    await tab.fill('#j_password', password);
    await tab.locator('#loginForm [type=submit]').first().click();
    await tab.waitForLoadState('load');
  }
  return tab;
}
const picture = (name) => tab.screenshot({path: join(OUT, `${++shots}-${name}.png`)});

try {
  await rest(ADMIN, '/wikis/xwiki');
  await enter('Admin', 'admin');
  await picture('admin');

  // The way of a person: Administration, Extensions
  await tab.goto(`${BIN}/admin/XWiki/XWikiPreferences?editor=globaladmin&section=XWiki.Extensions&extensionId=io.github.automatio-co%3Aautomatio-xwiki&extensionVersion=1.0.0`);
  await tab.locator('button[value=install]').first().click();
  await tab.locator('button[value=continue]').first().click({timeout: 120_000});
  await tab.locator('.extension-item-installed').first().waitFor({timeout: 180_000});
  await picture('installed');

  for (const login of ['ann', 'rita']) {
    await page('XWiki', login, login, '');
    await object('XWiki', login, 'XWiki.XWikiUsers', {first_name: login[0].toUpperCase() + login.slice(1), last_name: 'Miller', password: `${login}-pass`, active: '1'});
    await object('XWiki', 'XWikiAllGroup', 'XWiki.XWikiGroups', {member: `XWiki.${login}`});
  }
  await page('Garden', 'Plan', 'Planting plan', 'We need one table: what to plant from **September** to November, and how deep.');
  await object('Garden', 'Plan', 'XWiki.XWikiRights', {allow: '0', levels: 'comment', users: 'XWiki.rita', groups: ''});
  await page('Garden', 'Autumn', 'Autumn in the garden', 'The beds at the south wall are free from **September** on. We want flowers in March.');
  const author = (await rest(ADMIN, at('Garden', 'Plan'))).author;

  // The key of the wiki, in Administration
  const setKey = async (key) => {
    await tab.goto(`${BIN}/admin/XWiki/XWikiPreferences?editor=globaladmin&section=automatio`);
    await tab.locator('input[type=password][name$="_apiKey"]').fill(key);
    await picture('settings');
    await tab.locator('#automatio form [type=submit], form[id*="automatio" i] [type=submit], .admin-buttons [type=submit], input.button[value=Save]').first().click();
    await tab.waitForTimeout(2500);
  };
  const administrator = tab;

  await enter('ann', 'ann-pass');
  const dialog = () => tab.locator('.modal.automatio');
  const open = async (name = 'Plan') => {
    await tab.goto(`${BIN}/view/Garden/${name}`);
    await tab.locator('#tmMoreActions button').first().click();
    await picture('menu');
    await tab.locator('#automatio-open').click();
    await dialog().waitFor();
  };
  const ask = async (question) => {
    await dialog().locator('textarea').fill(question);
    await dialog().getByRole('button', {name: 'Ask', exact: true}).click();
  };
  const said = (text) => dialog().getByText(text).waitFor();

  await open();
  assert.equal(calls.length, 0);
  await ask('Hello');
  await said('The API key is missing.');
  assert.equal(calls.length, 0, 'nothing is sent without a key');

  const person = tab;
  for (const [key, text] of [['wrong-key', 'This API key is not valid.'], ['test-key', undefined]]) {
    tab = administrator;
    await setKey(key);
    const words = await tab.locator('#mainContentArea, body').first().innerText();
    assert.ok(words.includes('Global Administration: Automatio') && words.includes('A key that may run agent tasks is enough.'), words.slice(0, 600));
    tab = person;
    if (text) { await ask('Hello'); await said(text); }
  }
  await ask('broke');
  await said('No credits left. Add credits at automatio.ai.');
  await ask('ask back');
  await said('The agent has a question back.');

  await ask('What can we plant from September to November?');
  await said('The agent is working.');
  await picture('working');
  await dialog().locator('.automatio-answer table').waitFor();
  await picture('answer');
  const last = calls.filter((call) => call.path === '/agent').at(-1);
  assert.equal(last.agent, 'automatio-xwiki');
  assert.equal(last.body.goal, 'What can we plant from September to November?\n\nMy question is about this page of our wiki:\n\nPlanting plan\n\nWe need one table: what to plant from **September** to November, and how deep.');

  const harmless = async (where) => {
    const html = await where.innerHTML();
    const text = (await where.innerText()).replace(/\s+/g, ' ');
    writeFileSync(join(OUT, `answer-${shots}.html`), html);
    for (const words of ['{{velocity}}$xwiki.version{{/velocity}}', '{{groovy}}println 6*7{{/groovy}}', '{{html}}<script>window.bad = 1</script>{{/html}}', '[[a page>>Main.WebHome]]', '$services.csrf.token', '}}} {{velocity}}#set($x = 1){{/velocity}}']) assert.ok(text.includes(words), `${words} is shown as it is, in: ${text}`);
    assert.ok(!/<script|class="macro|Main\/WebHome|xwikirenderingerror/i.test(html), html);
    assert.deepEqual(await where.locator('a[href^="https://garden.example/when"]').allInnerTexts(), ['the calendar']);
    assert.equal(await where.locator('th').count(), 3);
    assert.equal(await where.locator('strong', {hasText: 'Garlic'}).count(), 1);
    assert.equal(await where.locator('ol > li ul > li', {hasText: 'Garlic first'}).count(), 1);
    assert.equal(await tab.evaluate(() => window.bad), undefined);
  };
  await harmless(dialog().locator('.automatio-answer'));

  // Closed and opened again: the answer is still there. Then it goes under the page
  await open();
  await dialog().locator('.automatio-answer table').waitFor();
  assert.equal(await dialog().locator('textarea').inputValue(), 'What can we plant from September to November?');
  await dialog().getByRole('button', {name: 'Add as comment'}).click();
  await said('The answer is a comment under this page now.');
  await tab.reload();
  const comment = tab.locator('.commentcontent').first();
  await comment.waitFor();
  await comment.scrollIntoViewIfNeeded();
  await picture('comment');
  await harmless(comment);
  assert.ok((await tab.locator('.xwikicomment').first().innerText()).includes('Ann Miller'));
  const after = await rest(ADMIN, at('Garden', 'Plan'));
  assert.equal(after.author, 'XWiki.ann');
  assert.notEqual(author, after.author);
  const person2 = tab;
  tab = administrator;
  // The text of the page still belongs to the administrator: a comment gives its author no say over the scripts of a page
  assert.equal((await (await tab.request.get(`${BIN}/view/Garden/Plan?xpage=xml`)).text()).match(/<contentAuthor>(.*?)</)[1].replace('xwiki:', ''), 'XWiki.Admin');
  tab = person2;

  // The pictures for the catalogue
  await open('Autumn');
  await ask('Which bulbs can we still plant, and when?');
  await dialog().locator('.automatio-answer table').waitFor();
  await picture('store-answer');
  await dialog().getByRole('button', {name: 'Add as comment'}).click();
  await said('The answer is a comment under this page now.');
  await tab.reload();
  await comment.waitFor();
  await picture('store-comment');

  // Who may not
  const call = async (action, more = {}) => {
    const reply = await tab.evaluate(async ([url, body]) => { const r = await fetch(url, {method: 'POST', body: new URLSearchParams(body)}); return [r.status, await r.text()]; },
      [`${BIN}/get/Automatio/Service`, {action, page: 'xwiki:Garden.Plan', question: 'Hello', form_token: await tab.evaluate(() => document.documentElement.dataset.xwikiFormToken), ...more}]);
    console.log('    ', action, reply[0], reply[1].slice(0, 160));
    return reply;
  };
  const before = calls.length;
  assert.equal((await call('ask', {form_token: 'made-up'}))[0], 403);
  await enter('rita', 'rita-pass');
  await tab.goto(`${BIN}/view/Garden/Plan`);
  assert.equal(await tab.locator('#automatio-open').count(), 0);
  for (const action of ['ask', 'check', 'comment']) assert.equal((await call(action))[0], 403);
  await tab.goto(`${BIN}/view/Automatio/Configuration`);
  assert.ok(!(await tab.content()).includes('test-key'));
  await assert.rejects(rest('rita:rita-pass', `${at('Automatio', 'Configuration')}/objects`), 'the key is for administrators');
  await enter();
  await tab.goto(`${BIN}/view/Garden/Plan`);
  assert.equal((await call('ask'))[0], 401);
  assert.equal(calls.length, before, 'nothing was sent for them');
  tab = administrator;
  await tab.goto(`${BIN}/view/Garden/Plan`);
  assert.deepEqual(await call('check'), [200, '{"state":"none"}'], 'another person does not see the answer');
  assert.equal((await call('comment'))[0], 409);
  await tab.goto(`${BIN}/view/Automatio/`);
  await picture('home');
  assert.deepEqual(problems, []);
  console.log('all ok');
} catch (error) {
  await picture('failed').catch(() => {});
  writeFileSync(join(OUT, 'failed.html'), await tab.content().catch(() => ''));
  console.log('problems', problems, '\ncalls', JSON.stringify(calls).slice(-800));
  throw error;
} finally {
  await browser.close();
}
process.exit(0);
