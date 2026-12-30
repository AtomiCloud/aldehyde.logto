// Stand-in for Google, for the mail service and for the app that asks for a sign-in. It only ever runs inside the
// harness' own docker network, which has no way out: the names below belong to Google outside of it.
//
//   https accounts.google.com            the consent page: sends the "person" set by the test straight back
//   https oauth2.googleapis.com          the code for an access token
//   https openidconnect.googleapis.com   who it is: exactly the fields the test set
//   https mail.example.test/send         Logto's http-email connector posts its mail here
//   http  control.example.test           for the test: POST /person, POST /notice-mode, GET /mails, GET /asked, GET /notices
//   http  app.example.test/callback      where the sign-in ends
//   http  notice.example.test            who gets the notice before a social account is connected
//   https site.example.test/profile      where the account page goes at the end
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';

/* eslint-disable @silverhand/fp/no-let, @silverhand/fp/no-mutation, @silverhand/fp/no-mutating-methods */
let person = null;
const codes = new Map();
const tokens = new Map();
const mails = [];
const asked = [];
const notices = [];
let noticeMode = 'accepted';

const bodyOf = async (request) => {
  const parts = [];
  for await (const part of request) parts.push(part);
  return Buffer.concat(parts).toString('utf8');
};
const json = (response, status, value) => {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(value));
};

const secure = async (request, response) => {
  const host = request.headers.host?.split(':')[0];
  const url = new URL(request.url, `https://${host}`);
  asked.push(`${request.method} ${host}${url.pathname}`);
  if (host === 'accounts.google.com' && url.pathname === '/o/oauth2/v2/auth') {
    if (!person) return json(response, 500, { error: 'no person set' });
    const back = new URL(url.searchParams.get('redirect_uri'));
    if (person.cancel) {
      back.searchParams.set('state', url.searchParams.get('state'));
      back.searchParams.set('error', 'access_denied');
      response.writeHead(302, { location: back.href });
      return response.end();
    }
    const code = randomBytes(12).toString('hex');
    codes.set(code, { person, redirectUri: back.href });
    back.searchParams.set('state', url.searchParams.get('state'));
    back.searchParams.set('code', code);
    response.writeHead(302, { location: back.href });
    return response.end();
  }
  if (host === 'oauth2.googleapis.com' && url.pathname === '/token') {
    const form = new URLSearchParams(await bodyOf(request));
    const known = codes.get(form.get('code'));
    codes.delete(form.get('code'));
    if (!known || known.redirectUri !== form.get('redirect_uri')) return json(response, 400, { error: 'invalid_grant' });
    const token = randomBytes(12).toString('hex');
    tokens.set(token, known.person);
    return json(response, 200, { access_token: token, scope: 'openid email profile', token_type: 'Bearer', expires_in: 3600 });
  }
  if (host === 'openidconnect.googleapis.com' && url.pathname === '/v1/userinfo') {
    const who = tokens.get(request.headers.authorization?.replace('Bearer ', ''));
    return who ? json(response, 200, who) : json(response, 401, { error: 'invalid_token' });
  }
  if (host === 'site.example.test') {
    response.writeHead(200, { 'content-type': 'text/html' });
    return response.end('<h1>Profile</h1>');
  }
  if (host === 'mail.example.test' && url.pathname === '/send') {
    mails.push(JSON.parse(await bodyOf(request)));
    return json(response, 200, {});
  }
  return json(response, 404, { error: 'not a stand-in' });
};

const plain = async (request, response) => {
  const url = new URL(request.url, 'http://control.example.test');
  if (url.pathname === '/callback') {
    response.writeHead(200, { 'content-type': 'text/html' });
    return response.end('<h1>Signed in</h1>');
  }
  if (url.pathname === '/person' && request.method === 'POST') {
    person = JSON.parse(await bodyOf(request));
    return json(response, 200, {});
  }
  if (url.pathname === '/account-link' && request.method === 'POST') {
    notices.push({ headers: request.headers, body: await bodyOf(request) });
    if (noticeMode === 'silent') return;
    if (noticeMode === 'slow') await new Promise((done) => { setTimeout(done, 4000); });
    return json(response, 200, { accepted: noticeMode !== 'refused' });
  }
  if (url.pathname === '/notice-mode' && request.method === 'POST') {
    noticeMode = await bodyOf(request);
    return json(response, 200, {});
  }
  if (url.pathname === '/notices') return json(response, 200, notices);
  if (url.pathname === '/mails') return json(response, 200, mails);
  if (url.pathname === '/asked') return json(response, 200, asked);
  return json(response, 404, {});
};
const safely = (handler) => (request, response) =>
  handler(request, response).catch((error) => json(response, 500, { error: String(error) }));

createSecureServer({ key: readFileSync('/tls/key.pem'), cert: readFileSync('/tls/cert.pem') }, safely(secure)).listen(443);
createServer(safely(plain)).listen(80);
console.log('stand-ins are up');
/* eslint-enable @silverhand/fp/no-let, @silverhand/fp/no-mutation, @silverhand/fp/no-mutating-methods */
