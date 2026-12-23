import {
  createLoadingScreenSource,
  loadingScreenMaxInFlight,
  loadingScreenMaxLate,
  loadingScreenReadTimeoutMs,
} from './experience-loading-screen.js';

const { jest } = import.meta;

const delayed = async (ms: number, value?: unknown) =>
  new Promise((resolve) => {
    setTimeout(() => {
      resolve(value);
    }, ms);
  });

describe('the lookup of an app\u2019s loading screen when the database is slow', () => {
  const warn = jest.fn();

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('uses 150 ms, a threshold of 4 late lookups and 8 lookups at most by default', () => {
    expect(loadingScreenReadTimeoutMs).toBe(150);
    expect(loadingScreenMaxLate).toBe(4);
    expect(loadingScreenMaxInFlight).toBe(8);
  });

  it('gives the default look after the deadline, drops the late answer, and warns once', async () => {
    const source = createLoadingScreenSource(
      async () => delayed(300, { page: { size: 50 } }),
      { warn },
      Date.now,
      { timeoutMs: 30 }
    );
    const started = Date.now();

    expect(await source('app')).toBeUndefined();
    expect(await source('app')).toBeUndefined();

    // Two waits of one deadline each, not two waits of the slow answer
    expect(Date.now() - started).toBeLessThan(250);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('30 ms');
    await delayed(350); // Let the late answers arrive: nothing happens
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('serves a fast answer without waiting for the deadline, and clears its timer', async () => {
    const source = createLoadingScreenSource(
      async () => ({ page: { size: 50 } }),
      { warn },
      Date.now,
      { timeoutMs: 5000 }
    );
    const started = Date.now();

    const setting = await source('app');
    expect(setting?.overrides.page?.size).toBe(50);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('survives a late failure (no unhandled rejection) and logs it as a slow read', async () => {
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    const source = createLoadingScreenSource(
      async () =>
        new Promise((_resolve, reject) => {
          setTimeout(() => {
            reject(new Error('late boom'));
          }, 80);
        }),
      { warn },
      Date.now,
      { timeoutMs: 20 }
    );

    expect(await source('app')).toBeUndefined();
    await delayed(150);
    process.off('unhandledRejection', unhandled);

    expect(unhandled).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('never lets more timed-out lookups pile up than the limit, and recovers when they finish', async () => {
    const read = jest.fn(async () => delayed(100, null));
    const source = createLoadingScreenSource(read, { warn }, Date.now, {
      timeoutMs: 20,
      maxLate: 2,
    });

    // Each page waits for its own deadline, so the timed-out lookups pile up one after another
    await source('app');
    await source('app');
    await source('app');
    await source('app');
    expect(read).toHaveBeenCalledTimes(2);

    await delayed(150); // The slow lookups finished
    await source('app');
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('does not limit healthy lookups below the overall limit', async () => {
    const read = jest.fn(async () => delayed(5, null));
    const source = createLoadingScreenSource(read, { warn });

    await Promise.all(Array.from({ length: 8 }, async () => source('app')));
    expect(read).toHaveBeenCalledTimes(8);
    expect(warn).not.toHaveBeenCalled();
  });

  it('stops at the overall limit during the first moments of an outage', async () => {
    const read = jest.fn(async () => delayed(100, null));
    const source = createLoadingScreenSource(read, { warn }, Date.now, {
      timeoutMs: 500,
      maxInFlight: 3,
    });

    await Promise.all(Array.from({ length: 10 }, async () => source('app')));
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('counts a failed lookup as finished too', async () => {
    const read = jest.fn(async () => {
      throw new Error('db down');
    });
    const source = createLoadingScreenSource(read, { warn }, Date.now, {
      maxInFlight: 1,
      maxLate: 1,
    });

    await source('app');
    await source('app');
    expect(read).toHaveBeenCalledTimes(2);
  });
});
