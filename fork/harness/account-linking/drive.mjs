// Drives a real browser through the real sign-in page and the real Google connector of a built image. Everything it says
// about an account is read from the Management API and from the subject of the ID token, never from the page.
import { createHash, randomBytes } from 'node:crypto';
import { chromium } from 'playwright';

/* eslint-disable @silverhand/fp/no-let, @silverhand/fp/no-mutation, no-await-in-loop */
const auth = 'http://auth.example.test:3001';
const callback = 'http://app.example.test/callback';
const control = 'http://control.example.test';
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
const api = async (method, path, body) => {
  const r = await fetch(`${auth}/api${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }),
  });
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${(await r.text()).slice(0, 400)}`);
  return r.status === 204 ? null : r.json();
};
const person = async (who) => fetch(`${control}/person`, { method: 'POST', body: JSON.stringify(who) });
const mails = async () => (await fetch(`${control}/mails`)).json();
const users = async () => api('GET', '/users?page_size=100');
const byEmail = async (email) => (await users()).filter((u) => u.primaryEmail?.toLowerCase() === email.toLowerCase());
const user = async (id) => api('GET', `/users/${id}`);
/** What must not change by a second way: the account itself and what hangs on it. */
const kept = (u) => ({ id: u.id, email: u.primaryEmail, note: u.customData?.note });

// the sign-in settings of both our environments (the provisioner of the product sets the same ones)
await api('POST', '/connectors', { id: 'google', connectorId: 'google-universal', config: { clientId: 'stand-in', clientSecret: 'stand-in', scope: 'openid email profile' } });
await api('POST', '/connectors', { connectorId: 'http-email', config: { endpoint: 'https://mail.example.test/send', authorization: 'none' } });
const sie = await api('PATCH', '/sign-in-exp', {
  signInMode: 'SignInAndRegister',
  signUp: { identifiers: ['email'], password: false, verify: true, secondaryIdentifiers: [] },
  signIn: { methods: [{ identifier: 'email', password: false, verificationCode: true, isPasswordPrimary: false }] },
  socialSignInConnectorTargets: ['google'],
  socialSignIn: { automaticAccountLinking: process.env.PLANT !== 'no-linking' },
  termsOfUseUrl: 'https://site.example.test/terms',
  privacyPolicyUrl: 'https://site.example.test/privacy',
  agreeToTermsPolicy: 'Automatic',
});
if (!sie.socialSignInConnectorTargets.includes('google')) throw new Error('Google is not on the sign-in page');
const app = await api('POST', '/applications', { name: 'website', type: 'Traditional', oidcClientMetadata: { redirectUris: [callback], postLogoutRedirectUris: [] } });
const [{ value: appSecret }] = await api('GET', `/applications/${app.id}/secrets`);

const browser = await chromium.launch({ args: ['--no-sandbox'] });
let step = 0;

/** One sign-in from start to end in a fresh browser: `how` presses what a customer presses. Gives the account that opened. */
const signIn = async (how) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'en-US' });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const verifier = randomBytes(32).toString('base64url');
  const start = new URL('/oidc/auth', auth);
  start.search = new URLSearchParams({
    client_id: app.id,
    redirect_uri: callback,
    response_type: 'code',
    scope: 'openid email profile',
    prompt: 'login consent',
    state: 'probe',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  });
  let said = '';
  try {
    await page.goto(start.href);
    await how(page);
    for (let i = 0; i < 100 && !page.url().startsWith(callback); i += 1) {
      // the questions a new customer gets ("create a new account?")
      const yes = page.locator('[role=dialog] button[type=button], .ReactModal__Content button').last();
      if (await yes.isVisible().catch(() => false)) await yes.click({ timeout: 2000 }).catch(() => {});
      // a refusal is a short message on the sign-in page, gone after some seconds
      said ||= (await page.locator('body').innerText().catch(() => '')).match(/This account is already[^\n]*/)?.[0] ?? '';
      await wait(200);
    }
    if (!page.url().startsWith(callback)) {
      return { said, stopped: (await page.locator('body').innerText()).replaceAll(/\s+/g, ' ').slice(0, 300), at: new URL(page.url()).pathname };
    }
    const r = await fetch(`${auth}/oidc/token`, {
      method: 'POST',
      headers: { authorization: `Basic ${Buffer.from(`${app.id}:${appSecret}`).toString('base64')}` },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: new URL(page.url()).searchParams.get('code'), redirect_uri: callback, code_verifier: verifier }),
    });
    const answer = await r.json();
    const idToken = answer.id_token;
    if (!idToken) throw new Error(`no ID token: ${r.status} ${answer.error} ${answer.error_description}`);
    return { id: JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString()).sub };
  } finally {
    step += 1;
    await page.screenshot({ path: `/out/${String(step).padStart(2, '0')}.png` }).catch(() => {});
    await context.close();
  }
};
const byCode = async (email) =>
  signIn(async (page) => {
    const before = (await mails()).length;
    await page.locator('input[name=identifier]').fill(email);
    await page.locator('button[type=submit]').click();
    for (let i = 0; i < 100 && (await mails()).length === before; i += 1) await wait(100);
    const mail = (await mails()).at(-1);
    if (mail?.to !== email) throw new Error(`no code went to the address that asked: ${JSON.stringify(mail)}`);
    await page.locator('input[inputmode=numeric]').first().waitFor();
    await page.locator('input[inputmode=numeric]').first().click();
    await page.keyboard.type(mail.payload.code, { delay: 50 });
  });
const byGoogle = async (who) => {
  await person(who);
  return signIn(async (page) => page.getByRole('button', { name: /google/i }).click());
};
const google = (sub, email, verified = true) => ({ sub, email, email_verified: verified, name: `Person ${sub}` });

console.log('1. E-mail code first, then Google with the same checked address');
{
  const first = await byCode('first@example.test');
  await api('PATCH', `/users/${first.id}/custom-data`, { customData: { note: 'orders and saved people' } });
  const before = await user(first.id);
  check('the code made one account', Boolean(first.id) && Object.keys(before.identities).length === 0, first);
  const second = await byGoogle(google('g-first', 'first@example.test'));
  check('Google opens the SAME account', second.id === first.id, { first, second });
  const after = await user(first.id);
  check('nothing of the account changed', JSON.stringify(kept(after)) === JSON.stringify(kept(before)), { before: kept(before), after: kept(after) });
  check('Google stands on it now', after.identities.google?.userId === 'g-first', after.identities);
  check('one account with that address', (await byEmail('first@example.test')).length === 1);
  check('the code still opens it', (await byCode('first@example.test')).id === first.id);
}

console.log('2. Google first, then an e-mail code to the same address');
{
  const first = await byGoogle(google('g-second', 'second@example.test'));
  check('Google made one account', Boolean(first.id), first);
  const before = await user(first.id);
  check('its checked address became the e-mail of the account', before.primaryEmail === 'second@example.test', before.primaryEmail);
  await api('PATCH', `/users/${first.id}/custom-data`, { customData: { note: 'orders and saved people' } });
  const second = await byCode('second@example.test');
  check('the code opens the SAME account', second.id === first.id, { first, second });
  const after = await user(first.id);
  check('Google is still on it, nothing lost', after.identities.google?.userId === 'g-second' && after.customData.note === 'orders and saved people', after);
  check('one account with that address', (await byEmail('second@example.test')).length === 1);
}

console.log('3. Google says the address is NOT checked: never the account that has it');
{
  const owner = await byCode('third@example.test');
  const other = await byGoogle(google('g-third', 'third@example.test', false));
  check('it does not open that account', other.id !== owner.id, { owner, other });
  check('that account got no Google', Object.keys((await user(owner.id)).identities).length === 0);
  check('still one account with that address', (await byEmail('third@example.test')).length === 1);
  console.log(`  (what the person sees instead: ${other.id ? 'a new account without an e-mail' : JSON.stringify(other)})`);
}

console.log('4. This Google already opens an account: its address moved to one that belongs to somebody else');
{
  const holder = await byGoogle(google('g-fourth', 'fourth@example.test'));
  const somebody = await byCode('somebody@example.test');
  const again = await byGoogle(google('g-fourth', 'somebody@example.test'));
  check('it opens its own account, not the other one', again.id === holder.id && again.id !== somebody.id, { holder, somebody, again });
  check('the other account got no Google', Object.keys((await user(somebody.id)).identities).length === 0);
  check('its own account keeps its e-mail', (await user(holder.id)).primaryEmail === 'fourth@example.test');
}

console.log('5. A second Google account with the same checked address never takes the place of the first');
{
  const [before] = await byEmail('first@example.test');
  const second = await byGoogle(google('g-first-b', 'first@example.test'));
  const after = await user(before.id);
  check('nobody gets in with it', !second.id && second.at === '/sign-in', second);
  check('the words name the way that works', second.said === 'This account is already connected to another Google login. Use the code we send to your e-mail.', second.said);
  check('the first Google stays', after.identities.google?.userId === 'g-first', after.identities);
  check('nothing of the account changed', JSON.stringify(kept(after)) === JSON.stringify(kept(before)), after);
  check('one account with that address', (await byEmail('first@example.test')).length === 1);
  const again = await byGoogle(google('g-first', 'first@example.test'));
  check('the first Google still opens it', again.id === before.id, again);
  const code = await byCode('first@example.test');
  check('the code still opens it', code.id === before.id, code);
}

console.log('6. The same address in other letters');
{
  const first = await byCode('fifth@example.test');
  const second = await byGoogle(google('g-fifth', 'Fifth@Example.test'));
  check('Google opens the same account', second.id === first.id, { first, second });
  check('one account with that address', (await byEmail('fifth@example.test')).length === 1);
}

const asked = await (await fetch(`${control}/asked`)).json();
check('the stand-in was really asked as Google', asked.filter((a) => a === 'POST openidconnect.googleapis.com/v1/userinfo').length >= 7, asked);
await browser.close();
console.log(failures.length === 0 ? 'ALL GOOD' : `${failures.length} WRONG: ${failures.join(' | ')}`);
process.exit(failures.length === 0 ? 0 : 1);
/* eslint-enable @silverhand/fp/no-let, @silverhand/fp/no-mutation, no-await-in-loop */
