// Drives a real browser through the account page of a built image with ACCOUNT_LINK_ONLY: sign in, a code, the real
// Google connector, the notice, the way back. What an account has is read from the Management API, never from the page.
import { createHmac } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

/* eslint-disable @silverhand/fp/no-let, @silverhand/fp/no-mutation, @silverhand/fp/no-mutating-methods, no-await-in-loop */
const auth = 'http://localhost:3001';
const control = 'http://control.example.test';
const site = 'https://site.example.test/profile';
const start = `${auth}/account/social/google`;
const { M2M_ID: m2mId, M2M_SECRET: m2mSecret, NOTICE_KEY: noticeKey } = process.env;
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
const call = async (method, path, body, bearer = token) => {
  const r = await fetch(`${auth}/api${path}`, {
    method,
    headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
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
const noticeMode = async (mode) => fetch(`${control}/notice-mode`, { method: 'POST', body: mode });
const mails = async () => (await fetch(`${control}/mails`)).json();
const notices = async () => (await fetch(`${control}/notices`)).json();
const byEmail = async (email) => (await api('GET', '/users?page_size=100')).find((u) => u.primaryEmail === email);
const user = async (id) => api('GET', `/users/${id}`);
/** Everything of an account that must stay as it was after a refusal. */
const kept = (u) => JSON.stringify({ id: u.id, email: u.primaryEmail, identities: u.identities, customData: u.customData });

await api('POST', '/connectors', { id: 'google', connectorId: 'google-universal', config: { clientId: 'stand-in', clientSecret: 'stand-in', scope: 'openid email profile' } });
await api('POST', '/connectors', { connectorId: 'http-email', config: { endpoint: 'https://mail.example.test/send', authorization: 'none' } });
await api('PATCH', '/sign-in-exp', {
  signInMode: 'SignInAndRegister',
  signUp: { identifiers: ['email'], password: false, verify: true, secondaryIdentifiers: [] },
  signIn: { methods: [{ identifier: 'email', password: false, verificationCode: true, isPasswordPrimary: false }] },
  socialSignInConnectorTargets: ['google'],
  socialSignIn: { automaticAccountLinking: true },
});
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
const open = async (url, locale = 'en-US') => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, locale, viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  last.page = page;
  last.said = [];
  page.on('console', (message) => last.said.push(message.text()));
  page.on('pageerror', (error) => last.said.push(error.message));
  page.on('response', (r) => { if (r.status() >= 400) last.said.push(`${r.status()} ${r.request().method()} ${r.url()}`); });
  const seen = { bearer: '' };
  page.on('request', (r) => {
    if (r.url().endsWith('/api/my-account')) seen.bearer = r.headers().authorization?.replace('Bearer ', '') ?? seen.bearer;
  });
  await page.goto(url);
  return { context, page, seen };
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
const sendButton = (page) => page.getByRole('button', { name: /Send verification code|发送验证码/ });
const signInToPage = async (email, url = start, locale = undefined) => {
  const opened = await open(url, locale);
  await signIn(opened.page, email, async () => sendButton(opened.page).isVisible().catch(() => false));
  const there = await sendButton(opened.page).waitFor().then(() => true, () => false);
  if (!there) {
    check('the page to connect Google is there', false, await words(opened.page));
    process.exit(1);
  }
  return opened;
};
/** The one act: code, then Google (which answers at once). */
const connect = async (page) => {
  const before = (await mails()).length;
  await sendButton(page).click();
  await page.locator('input[inputmode=numeric]').first().waitFor();
  return typeCode(page, before);
};
const arrives = async (page) => page.waitForURL(site, { timeout: 15_000 }).then(() => true, () => page.url());

console.log('1. Connect a Google account with another address');
let first;
{
  await person(google('g-first', 'other@example.test'));
  const { context, page, seen } = await signInToPage('first@example.test', `${start}?redirect=https%3A%2F%2Felsewhere.example.test`);
  first = await byEmail('first@example.test');
  await api('PATCH', `/users/${first.id}/custom-data`, { customData: { note: 'orders and saved people' } });
  check('the page names the address and Google', /first@example\.test.*Google account/.test(await words(page)), await words(page));
  await shot(page, 'start-en');
  const mail = await connect(page);
  check('the code goes to the address of the account', mail.to === 'first@example.test' && mail.type === 'UserPermissionValidation', mail);
  check('it ends at the one address, not at the one of the URL', (await arrives(page)) === true, page.url());
  const after = await user(first.id);
  check('Google stands on the account', after.identities.google?.userId === 'g-first', after.identities);
  check('nothing else changed', after.primaryEmail === 'first@example.test' && after.customData.note === 'orders and saved people', after);

  const [notice, ...more] = await notices();
  const body = JSON.parse(notice.body);
  const stamp = notice.headers['x-timestamp'];
  check('one notice, with the address that got the code', more.length === 0 && body.userId === first.id && body.way === 'google' && body.email === 'first@example.test' && Object.keys(body).length === 4, body);
  check('the notice is signed', notice.headers['x-signature'] === createHmac('sha256', noticeKey).update(`${stamp}.${notice.body}`).digest('hex'), notice.headers);

  const event = `/users/${first.id}/account-link-events/${body.eventId}`;
  const state = await call('GET', event);
  check('the event is committed', state.status === 200 && state.body.state === 'committed' && !Number.isNaN(Date.parse(state.body.committedAt)), state);
  check('acknowledged with another state: 409', (await call('POST', `${event}/acknowledgement`, { state: 'over' })).status === 409);
  check('acknowledged twice: 204', (await call('POST', `${event}/acknowledgement`, { state: 'committed' })).status === 204 && (await call('POST', `${event}/acknowledgement`, { state: 'committed' })).status === 204);
  const unknown = await call('GET', `/users/${first.id}/account-link-events/never-there`);
  check('another event is unknown', unknown.status === 200 && unknown.body.state === 'unknown', unknown);
  const gone = await call('GET', `/users/nobody/account-link-events/${body.eventId}`);
  check('a user that is gone: 404 with its code', gone.status === 404 && gone.body.code === 'user.user_not_exist', gone);

  console.log('   with the token of this page, straight to the API');
  const google2 = { newIdentifierVerificationRecordId: 'x' };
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
  ]) {
    const answer = await call(method, path, payload, seen.bearer);
    check(`${method} ${path}: 403`, answer.status === 403 && answer.body.code === 'auth.forbidden', answer);
  }
  const late = await call('POST', '/my-account/identities', google2, seen.bearer);
  check('POST /my-account/identities without an attempt: 403', late.status === 403 && late.body.code === 'user.account_link_expired', late);
  check('the account is as it was', kept(await user(first.id)) === kept(after));
  await context.close();

  const again = await open(start);
  await again.page.getByRole('button', { name: /google/i }).click();
  check('Google opens the same account, which leaves at once', (await arrives(again.page)) === true, again.page.url());
  const read = await call('GET', '/my-account', undefined, again.seen.bearer);
  check('it is the same account', read.body.id === first.id, read);
  await again.context.close();
}

console.log('2. Cancelled');
{
  const { context, page } = await signInToPage('second@example.test');
  const before = await byEmail('second@example.test');
  await person({ cancel: true });
  await connect(page);
  check('at Google: back to the one address', (await arrives(page)) === true, page.url());
  check('nothing changed, no notice', kept(await user(before.id)) === kept(before) && (await notices()).length === 1);
  await page.goto(start);
  await sendButton(page).waitFor();
  await page.getByText('Back', { exact: true }).first().click();
  check('on the page: back to the one address', (await arrives(page)) === true, page.url());
  await context.close();
}

console.log('3. The receiver of the notice does not say yes');
{
  await person(google('g-second', 'second.g@example.test'));
  const { context, page } = await signInToPage('second@example.test');
  const before = await byEmail('second@example.test');
  for (const mode of ['refused', 'slow', 'silent']) {
    await noticeMode(mode);
    await page.goto(start);
    await connect(page);
    const text = await waitForWords(page, /Nothing was changed/);
    check(`${mode}: the page says it`, /We could not connect it just now\. Nothing was changed\. Try again\./.test(text), text);
    if (mode === 'refused') await shot(page, 'try-again');
    check(`${mode}: nothing changed`, kept(await user(before.id)) === kept(before));
    const { eventId } = JSON.parse((await notices()).at(-1).body);
    const { body } = await call('GET', `/users/${before.id}/account-link-events/${eventId}`);
    check(`${mode}: the event is open, not over`, body.state === 'open', body);
  }
  await noticeMode('accepted');
  await page.getByRole('button', { name: 'Go back' }).click();
  check('the way out is the one address', (await arrives(page)) === true, page.url());
  await page.goto(start);
  await connect(page);
  check('the next try works', (await arrives(page)) === true && (await user(before.id)).identities.google?.userId === 'g-second', page.url());
  await context.close();
}

console.log('4. The Google account opens another account');
{
  await person(google('g-first', 'other@example.test'));
  const { context, page } = await signInToPage('third@example.test');
  const before = await byEmail('third@example.test');
  const sent = (await notices()).length;
  await connect(page);
  const text = await waitForWords(page, /Nothing was changed/);
  check('the words, without a detail', /This Google account can't be connected\. Nothing was changed\. Write to support\./.test(text) && !/first@|other@/.test(text), text);
  await shot(page, 'refused');
  check('nothing changed on both, and no notice', kept(await user(before.id)) === kept(before) && (await user(first.id)).identities.google?.userId === 'g-first' && (await notices()).length === sent);

  await api('PATCH', `/users/${before.id}`, { primaryEmail: null, username: 'without_email' });
  await page.goto(start);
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
  await api('PATCH', `/users/${before.id}/custom-data`, { customData: { testAccount: true } });
  let loads = 0;
  page.on('load', () => { loads += 1; });
  await page.goto(start);
  const seen = await waitForWords(page, /Page not found/);
  await wait(2000);
  check('sees nothing, and the page does not go round in circles', /Page not found/.test(seen) && loads <= 2, { seen, loads });
  await context.close();
}

console.log('7. In Chinese');
{
  await person(google('g-fourth', 'fourth.g@example.test'));
  const { context, page } = await signInToPage('fourth@example.test', start, 'zh-CN');
  const text = await words(page);
  check('the words', /连接其他登录方式.*fourth@example\.test.*Google 账号/.test(text), text);
  await shot(page, 'start-zh');
  await context.close();

  // The browser is English: only the address says Chinese, and the page signs in on its way
  await person(google('g-first', 'other@example.test'));
  const reader = await signInToPage('fourth@example.test', `${start}?ui_locales=zh-CN`);
  const stays = await words(reader.page);
  check('the language of the address stays after the sign-in', /连接其他登录方式.*fourth@example\.test/.test(stays), stays);
  await connect(reader.page);
  const refused = await waitForWords(reader.page, /Nothing was changed|未作任何更改/);
  check('a refusal in the language of the page', /无法连接此 Google 账号。未作任何更改。请联系客服。/.test(refused), refused);
  await shot(reader.page, 'refused-zh');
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
  const { context, page } = await signInToPage('fourth@example.test', `${start}?ui_locales=ms-MY%20ms`);
  const text = await words(page);
  check('the words of the page', /Sambungkan log masuk lain/.test(text), text);
  await connect(page);
  const refused = await waitForWords(page, /Nothing was changed|Tiada apa-apa diubah/);
  check('the refusal', /Akaun Google ini tidak dapat disambungkan\. Tiada apa-apa diubah\./.test(refused), refused);
  await shot(page, 'refused-ms');
  await noticeMode('refused');
  await person(google('g-malay', 'malay.g@example.test'));
  await page.goto(`${start}?ui_locales=ms-MY%20ms`);
  await connect(page);
  const again = await waitForWords(page, /Nothing was changed|Tiada apa-apa diubah/);
  check('try again', /Kami tidak dapat menyambungkannya buat masa ini\./.test(again), again);
  await noticeMode('accepted');

  // Answers that this service does not give today: the page must not show their text
  const other = 'A text in another language';
  const answer = async (path, status, body, expected, what) => {
    await page.route(path, (route) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ message: other, ...body }) }));
    await page.goto(`${start}?ui_locales=ms-MY%20ms`);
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
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await context.newPage();
    await page.goto(start);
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
    const back = await context.request.get(social.body.authorizationUri, { maxRedirects: 0 });
    const answer = new URL(back.headers().location);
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

console.log('9. The service is stopped after the notice, before the link');
{
  await person(google('g-fifth', 'fifth.g@example.test'));
  const { context, page } = await signInToPage('fifth@example.test');
  const before = await byEmail('fifth@example.test');
  const sent = (await notices()).length;
  await noticeMode('silent');
  await connect(page);
  for (let i = 0; i < 150 && (await notices()).length === sent; i += 1) await wait(50);
  const { eventId } = JSON.parse((await notices()).at(-1).body);
  writeFileSync('/out/stop-the-service', '');
  for (let i = 0; i < 100 && existsSync('/out/stop-the-service'); i += 1) await wait(100);
  let isBack = false;
  for (let i = 0; i < 120 && !isBack; i += 1) {
    isBack = await fetch(`${auth}/oidc/.well-known/openid-configuration`).then((r) => r.ok, () => false);
    await wait(500);
  }
  check('it was stopped and came back', isBack && !existsSync('/out/stop-the-service'));
  check('nothing was linked', kept(await user(before.id)) === kept(before));
  const { body } = await call('GET', `/users/${before.id}/account-link-events/${eventId}`);
  check('the event that the receiver knows is still there, and open', body.state === 'open', body);

  console.log('10. The answer to the link is lost');
  await noticeMode('accepted');
  await page.route('**/api/my-account/identities', async (route) => {
    await route.fetch();
    await route.abort();
  });
  await page.goto(start);
  await connect(page);
  await page.getByRole('button', { name: 'Go back' }).waitFor();
  const lost = await words(page);
  check('the page says that it does not know', /We don't know if it worked\. Go back and look\./.test(lost) && !/Nothing was changed/.test(lost), lost);
  await shot(page, 'not-known');
  const next = JSON.parse((await notices()).at(-1).body).eventId;
  const { body: written } = await call('GET', `/users/${before.id}/account-link-events/${next}`);
  check('the link is written, and the receiver is told so', written.state === 'committed' && next !== eventId && (await user(before.id)).identities.google?.userId === 'g-fifth', written);
  const { body: first } = await call('GET', `/users/${before.id}/account-link-events/${eventId}`);
  check('the event of before is not the one that linked', first.state === 'open', first);
  await page.goto(start);
  check('the page leaves at once: it is connected', (await arrives(page)) === true, page.url());

  let reads = 0;
  await page.route('**/api/my-account', async (route) => {
    reads += 1;
    await route.fulfill({ status: 500, contentType: 'application/json', body: '{"code":"entity.unknown","message":"x"}' });
  });
  await page.goto(start);
  await page.getByRole('button', { name: 'Go back' }).waitFor();
  const readsBefore = reads;
  await wait(4000);
  check('the user can not be read: an error, not a circle', reads === readsBefore && /Something went wrong/.test(await words(page)), { reads, readsBefore });
  await page.getByRole('button', { name: 'Go back' }).click();
  check('and the way out', (await arrives(page)) === true, page.url());
  await context.close();
}

console.log('11. The description of the APIs');
{
  const response = await fetch(`${auth}/api/swagger.json`);
  const { paths = {} } = response.ok ? await response.json() : {};
  const event = '/api/users/{userId}/account-link-events/{eventId}';
  check('has the two for the receiver', Boolean(paths[event]?.get?.description && paths[`${event}/acknowledgement`]?.post?.description), response.status);
}

await browser.close();
console.log(failures.length === 0 ? 'ALL GOOD' : `${failures.length} WRONG: ${failures.join(' | ')}`);
process.exit(failures.length === 0 ? 0 : 1);
/* eslint-enable @silverhand/fp/no-let, @silverhand/fp/no-mutation, @silverhand/fp/no-mutating-methods, no-await-in-loop */
