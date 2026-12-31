// Drives a real browser through the account page of a built image with ACCOUNT_LINK_ONLY: the website hands its user over,
// a code, the real Google connector, the way back. The receiver of the events is played with the Management API. What an
// account has is read from there too, never from the page.
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

/* eslint-disable @silverhand/fp/no-let, @silverhand/fp/no-mutation, @silverhand/fp/no-mutating-methods, no-await-in-loop */
const auth = 'http://localhost:3001';
const control = 'http://control.example.test';
const site = 'https://site.example.test/profile';
const callback = 'https://site.example.test/callback';
const start = `${auth}/account/social/google`;
const { M2M_ID: m2mId, M2M_SECRET: m2mSecret } = process.env;
const failures = [];
const check = (name, good, seen) => {
  console.log(`  ${good ? 'PASS' : 'FAIL'} ${name}${good ? '' : `: ${JSON.stringify(seen)}`}`);
  if (!good) failures.push(name);
};
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });

const token = await (async () => {
  const r = await fetch(`${auth}/oidc/token`, {
    method: 'POST',
    headers: { authorization: `Basic ${Buffer.from(`${m2mId}:${m2mSecret}`).toString('base64')}` },
    body: new URLSearchParams({ grant_type: 'client_credentials', resource: 'https://default.logto.app/api', scope: 'all' }),
  });
  return (await r.json()).access_token;
})();
const call = async (method, path, body, bearer = token, headers = {}) => {
  const r = await fetch(`${auth}/api${path}`, {
    method,
    headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json', ...headers },
    ...(body && { body: JSON.stringify(body) }),
  });
  const text = await r.text();
  return { status: r.status, body: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text };
};
const api = async (...request) => {
  const { status, body } = await call(...request);
  if (status >= 300) throw new Error(`${request[0]} ${request[1]}: ${status} ${JSON.stringify(body).slice(0, 400)}`);
  return body;
};
const person = async (who) => fetch(`${control}/person`, { method: 'POST', body: JSON.stringify(who) });
const google = (sub, email, verified = true) => ({ sub, email, email_verified: verified, name: `Person ${sub}` });
const mails = async () => (await fetch(`${control}/mails`)).json();
const byEmail = async (email) => (await api('GET', '/users?page_size=100')).find((u) => u.primaryEmail === email);
const user = async (id) => api('GET', `/users/${id}`);
/** Everything of an account that must stay as it was after a refusal. */
const kept = (u) => JSON.stringify({ id: u.id, email: u.primaryEmail, identities: u.identities, customData: u.customData });

// The receiver of the events
const events = async () => api('GET', '/account-link-events');
const openGate = async () => {
  if (process.env.PLANT === 'switch-off') {
    // Nobody is the receiver then. That run must be red further on, at the page itself
    const { status } = await call('POST', '/account-link-gate/rounds');
    return check('without the switch nobody opens the gate', status === 403, status);
  }
  const { round } = await api('POST', '/account-link-gate/rounds');
  return api('PUT', '/account-link-gate', { open: true, round });
};
const closeGate = async () => api('PUT', '/account-link-gate', { open: false });

await api('POST', '/connectors', { id: 'google', connectorId: 'google-universal', config: { clientId: 'stand-in', clientSecret: 'stand-in', scope: 'openid email profile' } });
await api('POST', '/connectors', { connectorId: 'http-email', config: { endpoint: 'https://mail.example.test/send', authorization: 'none' } });
await api('PATCH', '/sign-in-exp', {
  signInMode: 'SignInAndRegister',
  signUp: { identifiers: ['email'], password: false, verify: true, secondaryIdentifiers: [] },
  signIn: { methods: [{ identifier: 'email', password: false, verificationCode: true, isPasswordPrimary: false }] },
  socialSignInConnectorTargets: ['google'],
  socialSignIn: { automaticAccountLinking: true },
});
// Every other application may get everything in its ID token: the account page must not
await api('PUT', '/configs/id-token', { enabledExtendedClaims: ['custom_data', 'identities', 'sso_identities'] });
await api('PATCH', '/account-center', { enabled: true, fields: { email: 'ReadOnly', social: 'Edit', profile: 'Edit', password: 'Edit', mfa: 'Edit', session: 'Edit' } });

const browser = await chromium.launch({ args: ['--no-sandbox'] });
let step = 0;
/** What the last page showed and said, for a step that could not be done. */
const last = { page: undefined, said: [] };
process.on('uncaughtException', async (error) => {
  console.log(`  FAIL stopped: ${error.message.split('\n')[0]}`);
  if (last.page) {
    console.log(`  at ${last.page.url()}\n  ${await last.page.locator('body').innerText().catch(() => '')}\n  ${last.said.slice(-12).join('\n  ')}`);
    await last.page.screenshot({ path: '/out/99-stopped.png' }).catch(() => {});
  }
  process.exit(1);
});
const shot = async (page, name) => {
  step += 1;
  await page.screenshot({ path: `/out/${String(step).padStart(2, '0')}-${name}.png` });
};
/** A browser of its own, with all that its pages asked for and got. */
const newBrowser = async (locale = 'en-US') => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, locale, viewport: { width: 390, height: 844 } });
  return { context, page: await newTab(context) };
};
const newTab = async (context) => {
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  last.page = page;
  last.said = [];
  page.on('console', (message) => last.said.push(message.text()));
  page.on('pageerror', (error) => last.said.push(error.message));
  page.on('response', (r) => { if (r.status() >= 400) last.said.push(`${r.status()} ${r.request().method()} ${r.url()}`); });
  return page;
};
/** Collects every answer to the page, with the ID tokens read, and what the page sent with its requests. */
const listen = (page) => {
  const heard = { answers: [], bearer: '', grant: '', referrers: [], reads: 0 };
  const pending = [];
  page.on('request', (r) => {
    const headers = r.headers();
    if (headers.referer) heard.referrers.push(headers.referer);
    if (!r.url().startsWith(`${auth}/api/`) || !headers.authorization) return;
    heard.bearer = headers.authorization.replace('Bearer ', '');
    heard.grant = headers['account-link-grant'] ?? heard.grant;
    if (r.url().endsWith('/api/my-account')) heard.reads += 1;
  });
  page.on('response', (r) => {
    if (!/\/(api|oidc)\//.test(r.url())) return;
    pending.push(r.text().then((text) => {
      const idToken = text.startsWith('{') ? JSON.parse(text).id_token : undefined;
      const claims = idToken ? Buffer.from(idToken.split('.')[1], 'base64url').toString() : '';
      heard.answers.push(`${r.request().method()} ${new URL(r.url()).pathname} ${text} ${claims}`);
    }, () => {}));
  });
  heard.done = async () => { await Promise.all(pending); return heard.answers; };
  return heard;
};
const words = async (page) => (await page.locator('body').innerText()).replaceAll(/\s+/g, ' ');
const waitForWords = async (page, pattern) => {
  for (let i = 0; i < 150; i += 1) {
    const text = await words(page).catch(() => '');
    if (pattern.test(text)) return text;
    await wait(100);
  }
  return `NOT SEEN: ${await words(page)} (${page.url()})`;
};
const typeCode = async (page, before) => {
  for (let i = 0; i < 100 && (await mails()).length === before; i += 1) await wait(100);
  const mail = (await mails()).at(-1);
  await page.locator('input[inputmode=numeric]').first().click();
  await page.keyboard.type(mail.payload.code, { delay: 40 });
  return mail;
};
/** The sign-in page, by a code. A new customer is asked whether to make an account. */
const signIn = async (page, email, done) => {
  const before = (await mails()).length;
  await page.locator('input[name=identifier]').fill(email);
  await page.locator('button[type=submit]').click();
  await page.locator('input[inputmode=numeric]').first().waitFor();
  await typeCode(page, before);
  for (let i = 0; i < 100 && !(await done()); i += 1) {
    const yes = page.locator('[role=dialog] button[type=button], .ReactModal__Content button').last();
    if (await yes.isVisible().catch(() => false)) await yes.click({ timeout: 2000 }).catch(() => {});
    await wait(200);
  }
};
/** The website signs somebody in, in this browser, and gets the token of its session. */
const signInToSite = async (page, act) => {
  const verifier = randomBytes(32).toString('base64url');
  const url = new URL(`${auth}/oidc/auth`);
  for (const [key, value] of Object.entries({
    client_id: 'website-app', redirect_uri: callback, response_type: 'code', scope: 'openid', state: 'state',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
  })) url.searchParams.set(key, value);
  await page.goto(url.href);
  await act(page);
  await page.waitForURL((there) => there.href.startsWith(callback));
  const r = await fetch(`${auth}/oidc/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code', client_id: 'website-app', redirect_uri: callback,
      code: new URL(page.url()).searchParams.get('code'), code_verifier: verifier,
    }),
  });
  return (await r.json()).access_token;
};
/** What the sign-in service tells of whoever is signed in in this browser to a page that asks for everything, as the account page. */
const askForEverything = async (context) => {
  const page = await newTab(context);
  await page.route((url) => url.pathname === '/account' && url.searchParams.has('code'), async (route) => route.fulfill({ body: 'here' }));
  const verifier = randomBytes(32).toString('base64url');
  const url = new URL(`${auth}/oidc/auth`);
  for (const [key, value] of Object.entries({
    client_id: 'account-center', redirect_uri: `${auth}/account`, response_type: 'code', state: 'state', prompt: 'consent',
    scope: 'openid offline_access profile email phone identities custom_data',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
  })) url.searchParams.set(key, value);
  await page.goto(url.href);
  await page.waitForURL((there) => there.searchParams.has('code'));
  const ask = async (parameters) => {
    const r = await fetch(`${auth}/oidc/token`, { method: 'POST', body: new URLSearchParams({ client_id: 'account-center', ...parameters }) });
    return r.json();
  };
  const first = await ask({ grant_type: 'authorization_code', redirect_uri: `${auth}/account`, code: new URL(page.url()).searchParams.get('code'), code_verifier: verifier });
  const second = first.refresh_token ? await ask({ grant_type: 'refresh_token', refresh_token: first.refresh_token }) : {};
  await page.close();
  return Promise.all([first, second].map(async ({ id_token: idToken = '', access_token: bearer = '' }) => ({
    idToken: idToken && JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString()),
    userInfo: await fetch(`${auth}/oidc/me`, { headers: { authorization: `Bearer ${bearer}` } }).then((r) => r.json()),
  })));
};
const byCode = (email) => async (page) => signIn(page, email, async () => page.url().startsWith(callback));
const launch = async (siteToken) => {
  const { status, body } = await call('POST', '/my-account/link-launches', { purpose: 'google' }, siteToken);
  if (status === 201) appendFileSync('/out/secrets', `${body.launch}\n`);
  return status === 201 ? body.launch : `none-${status}`;
};
/** As the website sends the browser: from another place, so the page always loads anew. */
const openPage = async (page, value, query = '') => {
  await page.goto('about:blank');
  await page.goto(`${start}${query}#launch=${value}`);
};
const sendButton = (page) => page.getByRole('button', { name: /Send verification code|发送验证码/ });
/** Signed in at the website, handed over, and the page is there. */
const handOver = async (email, query, locale) => {
  const { context, page } = await newBrowser(locale);
  await openGate();
  const siteToken = await signInToSite(page, byCode(email));
  const heard = listen(page);
  await openPage(page, await launch(siteToken), query);
  const there = await sendButton(page).waitFor().then(() => true, () => false);
  if (!there) {
    check('the page to connect Google is there', false, await words(page));
    process.exit(1);
  }
  return { context, page, siteToken, heard, again: async () => { await openGate(); await openPage(page, await launch(siteToken), query); } };
};
/** The one act: code, then Google (which answers at once). */
const connect = async (page) => {
  await sendButton(page).waitFor();
  const before = (await mails()).length;
  await sendButton(page).click();
  await page.locator('input[inputmode=numeric]').first().waitFor();
  return typeCode(page, before);
};
const arrives = async (page) => page.waitForURL(site, { timeout: 15_000 }).then(() => true, () => page.url());
const back = (page) => page.getByRole('button', { name: 'Go back' });

console.log('1. Connect a Google account with another address');
let first;
{
  await person(google('g-first', 'other@example.test'));
  const { context, page, siteToken, heard, again } = await handOver('first@example.test', '?redirect=https%3A%2F%2Felsewhere.example.test&login_hint=somebody%40example.test');
  first = await byEmail('first@example.test');
  await api('PATCH', `/users/${first.id}/custom-data`, { customData: { note: 'orders and saved people' } });
  check('the value has left the address', !page.url().includes('launch') && !(await page.evaluate(() => window.location.hash)), page.url());
  check('the page names the address and Google', /first@example\.test.*Google account/.test(await words(page)), await words(page));
  const answers = await heard.done();
  const early = answers.slice(0, answers.findIndex((line) => line.startsWith('GET /api/my-account')));
  check('no answer before the grant tells an address, the sign-in of the page too', early.some((line) => line.startsWith('POST /oidc/token')) && !early.some((line) => line.includes('first@example.test')), early);
  check('no request tells where it came from', heard.referrers.length === 0, heard.referrers);
  await shot(page, 'start-en');
  const mail = await connect(page);
  check('the code goes to the address of the account', mail.to === 'first@example.test' && mail.type === 'UserPermissionValidation', mail);
  check('it ends at the one address, not at the one of the URL', (await arrives(page)) === true, page.url());
  appendFileSync('/out/secrets', `${heard.grant}\n`);
  const after = await user(first.id);
  check('Google stands on the account', after.identities.google?.userId === 'g-first', after.identities);
  check('nothing else changed', after.primaryEmail === 'first@example.test' && after.customData.note === 'orders and saved people', after);

  const [event, ...more] = await events();
  check('one event, with the address that got the code', more.length === 0 && event?.userId === first.id && event.way === 'google' && event.email === 'first@example.test' && !Number.isNaN(Date.parse(event.committedAt)), { event, more });
  const next = await call('GET', `/account-link-events?after=${encodeURIComponent(`${event.committedAt},${event.eventId}`)}`);
  check('nothing behind it', next.status === 200 && next.body.length === 0, next);
  const acknowledgement = `/account-link-events/${event.eventId}/acknowledgement`;
  check('acknowledged twice: 204', (await call('POST', acknowledgement)).status === 204 && (await call('POST', acknowledgement)).status === 204);
  check('then it is gone', (await events()).length === 0);
  check('an event that never was: 404', (await call('POST', '/account-link-events/never-there/acknowledgement')).status === 404);

  console.log('   with the tokens of the two, straight to the API');
  const google2 = { newIdentifierVerificationRecordId: 'x' };
  const grant = { 'account-link-grant': heard.grant };
  for (const [method, path, payload] of [
    ['PUT', '/my-account/identities', google2],
    ['DELETE', '/my-account/identities/google'],
    ['POST', '/my-account/primary-email', { email: 'x@example.test', newIdentifierVerificationRecordId: 'x' }],
    ['DELETE', '/my-account/primary-email'],
    ['POST', '/my-account/primary-phone', { phone: '1', newIdentifierVerificationRecordId: 'x' }],
    ['PATCH', '/my-account', { username: 'x' }],
    ['PATCH', '/my-account/profile', {}],
    ['POST', '/my-account/password', { password: 'x' }],
    ['GET', '/my-account/mfa-verifications'],
    ['GET', '/my-account/sessions'],
    ['POST', '/verifications/password', { password: 'x' }],
    ['POST', '/verifications/web-authn/registration'],
    ['POST', '/my-account/link-launches', { purpose: 'google' }],
  ]) {
    const answer = await call(method, path, payload, heard.bearer, grant);
    check(`the page: ${method} ${path}: 403`, answer.status === 403 && answer.body.code === 'auth.forbidden', answer);
  }
  for (const [method, path, payload] of [
    ['GET', '/my-account'],
    ['POST', '/my-account/identities', google2],
    ['POST', '/my-account/link-launches/redeem', { launch: 'x' }],
  ]) {
    const answer = await call(method, path, payload, siteToken, grant);
    check(`the website: ${method} ${path}: 403`, answer.status === 403 && answer.body.code === 'auth.forbidden', answer);
  }
  for (const [method, path, payload] of [['GET', '/my-account'], ['POST', '/my-account/identities', google2]]) {
    const late = await call(method, path, payload, heard.bearer, grant);
    check(`${method} ${path} with the grant of a link that is written: 403`, late.status === 403 && late.body.code === 'user.account_link_start_again', late);
  }
  check('the account is as it was', kept(await user(first.id)) === kept(after));

  await again();
  check('opened again: it is connected, so it leaves at once', (await arrives(page)) === true, page.url());
  await context.close();

  const other = await newBrowser();
  const opened = await signInToSite(other.page, async (there) => there.getByRole('button', { name: /google/i }).click());
  await openGate();
  const heardThere = listen(other.page);
  await openPage(other.page, await launch(opened));
  check('Google opens the same account', (await arrives(other.page)) === true && (await heardThere.done()).some((line) => line.startsWith('GET /api/my-account ') && line.includes(first.id)), other.page.url());
  await other.context.close();
}

console.log('2. Cancelled');
{
  const { context, page, again } = await handOver('second@example.test');
  const before = await byEmail('second@example.test');
  await person({ cancel: true });
  await connect(page);
  check('at Google: back to the one address', (await arrives(page)) === true, page.url());
  check('nothing changed, no event', kept(await user(before.id)) === kept(before) && (await events()).length === 0);
  await again();
  await sendButton(page).waitFor();
  await page.getByText('Back', { exact: true }).first().click();
  check('on the page: back to the one address', (await arrives(page)) === true, page.url());
  await context.close();
}

console.log('3. The gate is closed');
{
  await person(google('g-second', 'second.g@example.test'));
  const { context, page, siteToken, again } = await handOver('second@example.test');
  const before = await byEmail('second@example.test');
  const tryAgain = /We could not connect it just now\. Nothing was changed\. Try again\./;

  await closeGate();
  const sent = (await mails()).length;
  await sendButton(page).waitFor();
  await sendButton(page).click();
  const said = await waitForWords(page, /Nothing was changed/);
  check('before the code: the page says it, and no code goes out', tryAgain.test(said) && (await mails()).length === sent, said);

  const none = await call('POST', '/my-account/link-launches', { purpose: 'google' }, siteToken);
  check('the website gets no value: 503', none.status === 503 && none.body.code === 'user.account_link_try_again', none);

  await openGate();
  const value = await launch(siteToken);
  await closeGate();
  await openPage(page, value);
  check('before the hand-over: the page says it, without an address', tryAgain.test(await waitForWords(page, /Nothing was changed/)) && !/@/.test(await words(page)), await words(page));
  await openGate();
  await openPage(page, value);
  check('and the value is still good', await sendButton(page).waitFor().then(() => true, () => false), await words(page));

  // The receiver goes away while the user is at Google
  await page.route('**/api/verifications/social/verify', async (route) => { await closeGate(); await route.continue(); });
  await connect(page);
  const text = await waitForWords(page, /Nothing was changed/);
  check('before the link: the page says it', tryAgain.test(text), text);
  await shot(page, 'try-again');
  check('nothing changed, no event', kept(await user(before.id)) === kept(before) && (await events()).length === 0);
  await page.unroute('**/api/verifications/social/verify');
  await back(page).click();
  check('the way out is the one address', (await arrives(page)) === true, page.url());

  const early = await api('POST', '/account-link-gate/rounds');
  await closeGate();
  const late = await call('PUT', '/account-link-gate', { open: true, round: early.round });
  check('a round from before the close does not open: 409', late.status === 409 && late.body.code === 'user.account_link_round_over', late);

  await again();
  await connect(page);
  check('the next try works', (await arrives(page)) === true && (await user(before.id)).identities.google?.userId === 'g-second', page.url());
  await context.close();
}

console.log('4. The Google account opens another account');
{
  await person(google('g-first', 'other@example.test'));
  const { context, page, siteToken, again } = await handOver('third@example.test');
  const before = await byEmail('third@example.test');
  const sent = (await events()).length;
  await connect(page);
  const text = await waitForWords(page, /Nothing was changed/);
  check('the words, without a detail', /This Google account can't be connected\. Nothing was changed\. Write to support\./.test(text) && !/first@|other@/.test(text), text);
  await shot(page, 'refused');
  check('nothing changed on both, and no event', kept(await user(before.id)) === kept(before) && (await user(first.id)).identities.google?.userId === 'g-first' && (await events()).length === sent);

  await api('PATCH', `/users/${before.id}`, { primaryEmail: null, username: 'without_email' });
  await again();
  const none = await waitForWords(page, /no email address/);
  check('without an email: a sentence and no button', /Write to support/.test(none) && !(await sendButton(page).isVisible()), none);
  await shot(page, 'no-email');
  await api('PATCH', `/users/${before.id}`, { primaryEmail: 'third@example.test' });

  console.log('5. Nothing else is there');
  for (const path of ['', '/security', '/profile', '/sessions', '/email', '/password', '/passkey/add', '/social/google/remove', '/social/google/change', '/social/other']) {
    await page.goto(`${auth}/account${path}`);
    const seen = await waitForWords(page, /Page not found/);
    check(`/account${path}`, /^Page not found This page is not available\.$/.test(seen.trim()), seen);
  }
  await shot(page, 'nothing-here');

  console.log('6. The test account');
  await openGate();
  const value = await launch(siteToken);
  await api('PATCH', `/users/${before.id}/custom-data`, { customData: { testAccount: true } });
  const refused = await call('POST', '/my-account/link-launches', { purpose: 'google' }, siteToken);
  check('is handed over to nobody: 403', refused.status === 403 && refused.body.code === 'auth.forbidden', refused);
  let loads = 0;
  await page.goto('about:blank');
  page.on('load', () => { loads += 1; });
  await page.goto(`${start}#launch=${value}`);
  const seen = await waitForWords(page, /Page not found/);
  await wait(2000);
  check('sees nothing, and the page does not go round in circles', /Page not found/.test(seen) && loads <= 4, { seen, loads });
  await context.close();
}

console.log('6b. Without a hand-over, and with one of somebody else');
{
  const startAgain = /Please start again from your profile\. Nothing was changed\./;
  // Two people, each in a browser of their own
  const one = await newBrowser();
  const siteOfOne = await signInToSite(one.page, byCode('one@example.test'));
  const two = await newBrowser();
  await signInToSite(two.page, byCode('two@example.test'));
  const accountOfOne = await byEmail('one@example.test');
  // This one has connected Google before
  await api('PUT', `/users/${(await byEmail('two@example.test')).id}/identities/google`, { userId: 'g-of-two', details: { email: 'two.g@example.test' } });
  const accountOfTwo = await byEmail('two@example.test');
  const ofSomebody = (text) => ['one@example.test', 'two@example.test', 'g-of-two', 'two.g@example.test', accountOfOne.id].some((detail) => text.includes(detail));

  const heard = listen(two.page);
  await two.page.goto(start);
  const none = await waitForWords(two.page, /Nothing was changed/);
  check('no value: the page says it, and asks for no token', startAgain.test(none) && !/@/.test(none) && heard.bearer === '' && !(await heard.done()).some((line) => line.includes('/oidc/token')), { none, answers: heard.answers });
  await shot(two.page, 'start-again');
  await openGate();
  await openPage(two.page, 'made-up');
  check('a value that never was: the same words', startAgain.test(await waitForWords(two.page, /Nothing was changed/)) && !/@/.test(await words(two.page)), await words(two.page));

  // "Two" is signed in at the sign-in service, and "one" comes from the website: in a new tab, and in the tab of before
  for (const [what, page] of [['a new tab', await newTab(two.context)], ['the tab of before', two.page]]) {
    if (what !== 'a new tab') {
      // An older version of the page left tokens that tell the address
      await page.evaluate(() => {
        for (const key of ['idToken', 'refreshToken', 'accessToken']) localStorage.setItem(`logto:account-center:${key}`, 'of two@example.test');
      });
    }
    const there = listen(page);
    await openGate();
    const value = await launch(siteOfOne);
    await openPage(page, value);
    const text = await waitForWords(page, /Nothing was changed/);
    check(`${what}: another account is signed in here, and no word of whom`, /Another account is signed in here\. Nothing was changed\./.test(text) && !/@/.test(text), text);
    const answers = await there.done();
    check(`${what}: no answer tells one of the two, the tokens too`, answers.some((line) => line.startsWith('POST /oidc/token')) && !answers.some((line) => ofSomebody(line)) && there.reads === 0 && there.grant === '', answers);
    const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
    check(`${what}: nothing of the two stays in the browser`, !ofSomebody(stored) && !stored.includes(value), stored);
    if (what === 'a new tab') await shot(page, 'other-user');
    const used = await call('POST', '/my-account/link-launches/redeem', { launch: value }, there.bearer);
    check(`${what}: the value is used up, and says no more`, used.status === 403 && used.body.code === 'user.account_link_start_again', used);
  }
  const told = await askForEverything(two.context);
  check(
    'whoever asks for everything as the page gets the ID of the user and nothing else, also after a refresh',
    told.length === 2 && told.every(({ idToken, userInfo }) => idToken.sub === accountOfTwo.id && JSON.stringify(userInfo) === JSON.stringify({ sub: accountOfTwo.id })
      && Object.keys(idToken).every((claim) => ['sub', 'acr', 'amr', 'auth_time', 'at_hash', 'aud', 'exp', 'iat', 'iss', 'nonce', 'sid'].includes(claim))),
    told,
  );
  check('nothing changed on both', kept(await user(accountOfOne.id)) === kept(accountOfOne) && kept(await user(accountOfTwo.id)) === kept(accountOfTwo));

  await two.page.getByRole('button', { name: 'Sign out' }).click();
  check('the way out signs out and goes to the one address', (await arrives(two.page)) === true, two.page.url());
  await person(google('g-one', 'one.g@example.test'));
  await openGate();
  await openPage(two.page, await launch(siteOfOne));
  await signIn(two.page, 'one@example.test', async () => sendButton(two.page).isVisible().catch(() => false));
  await connect(two.page);
  check('then the right one signs in and connects', (await arrives(two.page)) === true && (await user(accountOfOne.id)).identities.google?.userId === 'g-one', two.page.url());
  await one.context.close();
  await two.context.close();
}

console.log('7. In Chinese');
{
  await person(google('g-fourth', 'fourth.g@example.test'));
  const { context, page } = await handOver('fourth@example.test', '', 'zh-CN');
  const text = await words(page);
  check('the words', /连接其他登录方式.*fourth@example\.test.*Google 账号/.test(text), text);
  await shot(page, 'start-zh');
  await context.close();

  // The browser is English: only the address says Chinese, and the page signs in on its way
  await person(google('g-first', 'other@example.test'));
  const reader = await handOver('fourth@example.test', '?ui_locales=zh-CN');
  const stays = await words(reader.page);
  check('the language of the address stays after the sign-in', /连接其他登录方式.*fourth@example\.test/.test(stays), stays);
  await connect(reader.page);
  const refused = await waitForWords(reader.page, /Nothing was changed|未作任何更改/);
  check('a refusal in the language of the page', /无法连接此 Google 账号。未作任何更改。请联系客服。/.test(refused), refused);
  await shot(reader.page, 'refused-zh');
  await reader.page.goto('about:blank');
  await reader.page.goto(`${start}?ui_locales=zh-CN#launch=made-up`);
  const again = await waitForWords(reader.page, /Nothing was changed|未作任何更改/);
  check('start again', /请从您的个人资料页重新开始。未作任何更改。/.test(again), again);
  await reader.context.close();
}

console.log('7b. In a language that only has custom phrases');
{
  await api('PUT', '/custom-phrases/ms-MY', { account_center: { connect: {
    title: 'Sambungkan log masuk lain',
    refused: 'Akaun {{connector}} ini tidak dapat disambungkan. Tiada apa-apa diubah. Tulis kepada sokongan.',
    try_again: 'Kami tidak dapat menyambungkannya buat masa ini. Tiada apa-apa diubah. Cuba lagi.',
    result_unknown: 'Kami tidak pasti sama ada ia berjaya. Kembali dan semak.',
  } } });
  const { context, page, again } = await handOver('fourth@example.test', '?ui_locales=ms-MY%20ms');
  const text = await words(page);
  check('the words of the page', /Sambungkan log masuk lain/.test(text), text);
  await connect(page);
  const refused = await waitForWords(page, /Nothing was changed|Tiada apa-apa diubah/);
  check('the refusal', /Akaun Google ini tidak dapat disambungkan\. Tiada apa-apa diubah\./.test(refused), refused);
  await shot(page, 'refused-ms');
  await person(google('g-malay', 'malay.g@example.test'));

  // Answers that this service does not give today: the page must not show their text
  const other = 'A text in another language';
  const answer = async (path, status, body, expected, what) => {
    await page.route(path, (route) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ message: other, ...body }) }));
    await again();
    await connect(page);
    const shown = await waitForWords(page, /Tiada apa-apa diubah|Kami tidak pasti|A text in another language/);
    check(what, expected.test(shown) && !shown.includes(other), shown);
    await page.unroute(path);
  };
  const link = '**/api/my-account/identities';
  await answer(link, 422, { code: 'user.made_up' }, /Kami tidak dapat menyambungkannya buat masa ini\./, 'a refusal with a code that the page does not know');
  await answer(link, 504, {}, /Kami tidak pasti sama ada ia berjaya\./, 'something in between answers with a text: nobody knows');
  await answer('**/api/verifications/social/verify', 422, { code: 'constructor' }, /Kami tidak dapat menyambungkannya buat masa ini\./, 'the proof of the provider is refused with a code that the page does not know');
  await context.close();
}

console.log('8. The API of the sign-in page: Google only with the address of the account');
{
  /** Signed in by a code, then a Google account is added by hand, as the page of upstream can do it. */
  const addAtSignIn = async (email, who) => {
    const { context, page } = await newBrowser();
    const url = new URL(`${auth}/oidc/auth`);
    for (const [key, value] of Object.entries({
      client_id: 'website-app', redirect_uri: callback, response_type: 'code', scope: 'openid', state: 'state',
      code_challenge: createHash('sha256').update('x').digest('base64url'), code_challenge_method: 'S256',
    })) url.searchParams.set(key, value);
    await page.goto(url.href);
    await page.locator('input[name=identifier]').waitFor();
    const experience = async (method, path, data) => {
      const r = await context.request.fetch(`${auth}/api/experience${path}`, { method, data });
      const text = await r.text();
      return { status: r.status(), body: text.startsWith('{') ? JSON.parse(text) : text };
    };
    await experience('PUT', '', { interactionEvent: 'SignIn' });
    const identifier = { type: 'email', value: email };
    const sent = await experience('POST', '/verification/verification-code', { identifier, interactionEvent: 'SignIn' });
    // An address gets only so many codes in a time; the one of before would be read below
    if (sent.status !== 200) throw new Error(`no code for ${email}: ${sent.status}`);
    const { verificationId } = sent.body;
    const { payload: { code } } = (await mails()).at(-1);
    const byCode = await experience('POST', '/verification/verification-code/verify', { identifier, verificationId, code });
    const identified = await experience('POST', '/identification', { verificationId });
    await person(who);
    const redirectUri = `${auth}/callback/google`;
    const social = await experience('POST', '/verification/social/google/authorization-uri', { state: 'state', redirectUri });
    const answered = await context.request.get(social.body.authorizationUri, { maxRedirects: 0 });
    const answer = new URL(answered.headers().location);
    const verified = await experience('POST', '/verification/social/google/verify', {
      verificationId: social.body.verificationId,
      connectorData: { code: answer.searchParams.get('code'), state: 'state', redirectUri },
    });
    const profile = await experience('POST', '/profile', { type: 'social', verificationId: social.body.verificationId });
    const submit = await experience('POST', '/submit');
    await context.close();
    return { steps: [byCode.status, identified.status, verified.status, profile.status], submit };
  };
  // A person of its own: an address gets only so many codes in ten minutes
  await api('POST', '/users', { primaryEmail: 'eighth@example.test' });
  const before = await byEmail('eighth@example.test');
  const other = await addAtSignIn('eighth@example.test', google('g-other', 'elsewhere@example.test'));
  check('another address: 403 at the end', other.submit.status === 403 && other.steps.every((status) => status < 300), other);
  const unchecked = await addAtSignIn('eighth@example.test', google('g-other', 'eighth@example.test', false));
  check('an address that Google did not check: 403', unchecked.submit.status === 403, unchecked);
  check('nothing changed', kept(await user(before.id)) === kept(before));
  const same = await addAtSignIn('eighth@example.test', google('g-eighth', 'Eighth@example.test'));
  check('the address of the account: linked, as before', same.submit.status === 200 && (await user(before.id)).identities.google?.userId === 'g-eighth', same);
}

console.log('9. The answer to the link is lost, and then the service stops');
{
  for (const { eventId } of await events()) await api('POST', `/account-link-events/${eventId}/acknowledgement`);
  await person(google('g-fifth', 'fifth.g@example.test'));
  const { context, page, again } = await handOver('fifth@example.test');
  const before = await byEmail('fifth@example.test');
  await page.route('**/api/my-account/identities', async (route) => {
    await route.fetch();
    await route.abort();
  });
  await connect(page);
  await back(page).waitFor();
  const lost = await words(page);
  check('the page says that it does not know', /We don't know if it worked\. Go back and look\./.test(lost) && !/Nothing was changed/.test(lost), lost);
  await shot(page, 'not-known');

  writeFileSync('/out/stop-the-service', '');
  for (let i = 0; i < 100 && existsSync('/out/stop-the-service'); i += 1) await wait(100);
  let isBack = false;
  for (let i = 0; i < 120 && !isBack; i += 1) {
    isBack = await fetch(`${auth}/oidc/.well-known/openid-configuration`).then((r) => r.ok, () => false);
    await wait(500);
  }
  check('it was stopped and came back', isBack && !existsSync('/out/stop-the-service'));
  const [event, ...more] = await events();
  check('the link is written, and the receiver finds it', more.length === 0 && event?.userId === before.id && event.email === 'fifth@example.test' && (await user(before.id)).identities.google?.userId === 'g-fifth', { event, more });
  await again();
  check('the page leaves at once: it is connected', (await arrives(page)) === true, page.url());

  let reads = 0;
  await page.route('**/api/my-account', async (route) => {
    reads += 1;
    await route.fulfill({ status: 500, contentType: 'application/json', body: '{"code":"entity.unknown","message":"x"}' });
  });
  await again();
  await back(page).waitFor();
  const readsBefore = reads;
  await wait(4000);
  // A read that failed is tried twice more, and then the page stops
  check('the user can not be read: an error, not a circle', reads === readsBefore && reads <= 3 && /Something went wrong/.test(await words(page)), { readsBefore, reads });
  await back(page).click();
  check('and the way out', (await arrives(page)) === true, page.url());
  await context.close();
}

console.log('10. The description of the APIs');
{
  const response = await fetch(`${auth}/api/swagger.json`);
  const { paths = {} } = response.ok ? await response.json() : {};
  const described = [
    ['/api/account-link-events', 'get'],
    ['/api/account-link-events/{eventId}/acknowledgement', 'post'],
    ['/api/account-link-gate/rounds', 'post'],
    ['/api/account-link-gate', 'put'],
  ];
  check('has the four for the receiver', described.every(([path, method]) => paths[path]?.[method]?.description), response.status);
}

await browser.close();
console.log(failures.length === 0 ? 'ALL GOOD' : `${failures.length} WRONG: ${failures.join(' | ')}`);
process.exit(failures.length === 0 ? 0 : 1);
/* eslint-enable @silverhand/fp/no-let, @silverhand/fp/no-mutation, @silverhand/fp/no-mutating-methods, no-await-in-loop */
