/**
 * AtomiCloud fork: tell the notice receiver about a link before it is written. The link is written
 * only when the receiver says that it has the notice.
 */
import { createHmac } from 'node:crypto';

import type { ConsoleLog } from '@logto/shared';
import { z } from 'zod';

import { buildAccountLinkTryAgainError } from '#src/errors/RequestError/account-link.js';
import type { AccountLinkConfig } from '#src/utils/account-link-config.js';

/** For everything: the connection, the answer and its body. */
const timeoutMs = 3000;

const acceptedGuard = z.object({ accepted: z.literal(true) }).strict();

type AccountLinkNotice = { eventId: string; userId: string; way: string; email: string };

/** Undefined when it was accepted, else why not. Never an address, an ID or a part of the answer. */
const send = async (
  { url, key }: AccountLinkConfig['notice'],
  notice: AccountLinkNotice
): Promise<string | undefined> => {
  const body = JSON.stringify(notice);
  const timestamp = String(Math.floor(Date.now() / 1000));

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-timestamp': timestamp,
        'x-signature': createHmac('sha256', key).update(`${timestamp}.${body}`).digest('hex'),
      },
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.status !== 200) {
      return `status ${response.status}`;
    }

    return acceptedGuard.safeParse(await response.json()).success ? undefined : 'another answer';
  } catch (error: unknown) {
    return error instanceof Error ? error.name : 'no answer';
  }
};

/** @throws {RequestError} 503 unless the receiver accepted the notice in time. */
export const sendAccountLinkNotice = async (
  config: AccountLinkConfig['notice'],
  notice: AccountLinkNotice,
  consoleLog: Pick<ConsoleLog, 'warn'>
) => {
  const problem = await send(config, notice);

  if (problem) {
    consoleLog.warn(`[account-link] the notice was not accepted (${problem}), nothing was linked`);
    throw buildAccountLinkTryAgainError();
  }
};
