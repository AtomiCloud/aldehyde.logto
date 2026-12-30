import { createHmac } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { type AddressInfo } from 'node:net';

import { sendAccountLinkNotice } from './account-link-notice.js';

const { jest } = import.meta;

const key = 'made-up-key-of-at-least-32-characters';
const notice = {
  eventId: 'event-1',
  userId: 'user-1',
  way: 'google',
  email: 'somebody@example.test',
};
const tryAgain = { code: 'user.account_link_try_again', status: 503 };

const readBody = async (request: IncomingMessage) => {
  const parts: Uint8Array[] = [];
  for await (const part of request) {
    // eslint-disable-next-line @silverhand/fp/no-mutating-methods -- a stream of buffers
    parts.push(part as Uint8Array);
  }
  return Buffer.concat(parts).toString('utf8');
};

describe('sendAccountLinkNotice', () => {
  const requests: Array<{ method?: string; headers: IncomingMessage['headers']; body: string }> =
    [];
  const answer = jest.fn((response: ServerResponse) => {
    response.end('{"accepted":true}');
  });
  const warn = jest.fn();
  const server: Server = createServer((request, response) => {
    void (async () => {
      const { method, headers } = request;
      // eslint-disable-next-line @silverhand/fp/no-mutating-methods
      requests.push({ method, headers, body: await readBody(request) });
      answer(response);
    })();
  });
  const send = async () => {
    const { port } = server.address() as AddressInfo;
    return sendAccountLinkNotice({ url: `http://127.0.0.1:${port}/notice`, key }, notice, { warn });
  };

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  });

  afterEach(() => {
    warn.mockClear();
  });

  it('sends the signed notice and takes the yes', async () => {
    const before = Math.floor(Date.now() / 1000);
    await expect(send()).resolves.toBeUndefined();

    const { method, headers, body } = requests.at(-1) ?? { headers: {}, body: '' };
    const timestamp = String(headers['x-timestamp']);
    expect(method).toBe('POST');
    expect(headers['content-type']).toBe('application/json');
    expect(JSON.parse(body)).toEqual(notice);
    expect(timestamp).toMatch(/^\d{10}$/);
    expect(Number(timestamp)).toBeGreaterThanOrEqual(before);
    expect(headers['x-signature']).toBe(
      createHmac('sha256', key).update(`${timestamp}.${body}`).digest('hex')
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it.each<[string, (response: ServerResponse) => void]>([
    ['a no', (response) => response.end('{"accepted":false}')],
    ['a text', (response) => response.end('{"accepted":"true"}')],
    ['something more', (response) => response.end('{"accepted":true,"email":"x"}')],
    ['nothing', (response) => response.end()],
    ['no JSON', (response) => response.end('accepted')],
    ['another 2xx', (response) => response.writeHead(202).end('{"accepted":true}')],
    ['an error', (response) => response.writeHead(500).end('{"accepted":true}')],
    ['a redirect', (response) => response.writeHead(307, { location: '/yes' }).end()],
    ['a cut connection', (response) => response.destroy()],
  ])('takes %s for a no', async (_, implementation) => {
    const { length } = requests;
    answer.mockImplementationOnce(implementation);

    await expect(send()).rejects.toMatchObject(tryAgain);
    // Also a redirect is not followed
    expect(requests).toHaveLength(length + 1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/example\.test|event-1|user-1|127\.0/);
  });

  it('takes a failure that is no error for a no', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockRejectedValueOnce('somebody@example.test');

    await expect(send()).rejects.toMatchObject(tryAgain);
    fetchSpy.mockRestore();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).toContain('no answer');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('example.test');
  });

  it.each<[string, (response: ServerResponse) => void]>([
    [
      'no answer',
      () => {
        // The request stays open
      },
    ],
    [
      'an answer that does not end',
      (response) => {
        response.writeHead(200).write('{"accepted":true}');
      },
    ],
  ])('waits 3 seconds in all for %s', async (_, implementation) => {
    answer.mockImplementationOnce(implementation);
    const start = Date.now();

    await expect(send()).rejects.toMatchObject(tryAgain);
    expect(Date.now() - start).toBeGreaterThan(2500);
    expect(Date.now() - start).toBeLessThan(4500);
  });
});
