/**
 * AtomiCloud fork patch: the loading screen an app chooses for itself. The setting lives in the Logto
 * application's own `custom_data` under `loadingScreen` (see `@logto/schemas` `loading-screen.ts`), so
 * it follows the app through the Management API and the Admin Console, and needs no migration.
 *
 * Order of precedence: the app's setting, then `ATOMI_EXPERIENCE_APPS`, then the deployment default
 * (`ATOMI_EXPERIENCE_BRAND` and `ATOMI_EXPERIENCE_LOADERS`), then upstream Logto's look. A bad piece is
 * skipped, so the next layer supplies it; sign-in never breaks.
 */
import { consoleLog } from '@logto/cli/lib/utils.js';
import {
  type ExperienceBrand,
  type ExperienceLoaders,
  type LoaderType,
  experienceBrands,
  isImageAllowedByCsp,
  loaderPresets,
  loaderTypes,
} from '@logto/schemas';

import { type LoaderOverrides, checkLoaderOverrides } from './experience-loaders.js';

type Logger = { warn: (message: string) => void };

/** What a page draws: both parts are absent for plain upstream Logto. */
type Look = { brand?: ExperienceBrand; loaders?: ExperienceLoaders };

/**
 * The checked setting of one app. `brand` is `undefined` when the app does not choose one (it keeps
 * the look it would have had), and `''` when it chooses upstream Logto's look.
 */
type AppLoadingScreen = { brand?: ExperienceBrand | ''; overrides: LoaderOverrides };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const brandNames: ReadonlySet<unknown> = new Set(experienceBrands);

const isBrand = (value: unknown): value is ExperienceBrand => brandNames.has(value);

const show = (value: unknown) => JSON.stringify(value).slice(0, 40);

/**
 * Checks the raw `loadingScreen` value. `null` and `undefined` mean "not set" and are silent;
 * anything else that is wrong becomes a problem and that piece is skipped.
 */
export const checkLoadingScreen = (
  value: unknown
): { setting?: AppLoadingScreen; problems: string[] } => {
  if (value === undefined || value === null) {
    return { problems: [] };
  }

  if (!isRecord(value)) {
    return { problems: [`expected an object, got ${show(value)}`] };
  }

  const { brand: rawBrand, ...types } = value;
  // Like ATOMI_EXPERIENCE_BRAND: trimmed and case-insensitive; an empty brand is upstream's look.
  const name = typeof rawBrand === 'string' ? rawBrand.trim().toLowerCase() : rawBrand;
  const hasBrand = rawBrand !== undefined && rawBrand !== null;
  const brand = name === '' ? '' : isBrand(name) ? name : undefined;
  const { overrides, problems } = checkLoaderOverrides(types, { allowImage: true });

  return {
    setting: { ...(brand !== undefined && { brand }), overrides },
    problems: [
      ...(hasBrand && brand === undefined
        ? [
            `brand: unknown brand ${show(rawBrand)} (known: ${experienceBrands.join(', ')}), ignored`,
          ]
        : []),
      ...problems,
    ],
  };
};

const hasOverrides = (overrides: LoaderOverrides) =>
  loaderTypes.some((type) => Object.keys(overrides[type] ?? {}).length > 0);

/** The brand and the loaders an app's own pieces go on top of. */
const startingPoint = (look: Look, chosen: AppLoadingScreen['brand']) => {
  if (chosen === undefined) {
    return { brand: look.brand, base: look.loaders ?? loaderPresets[look.brand ?? 'upstream'] };
  }

  // An empty brand is upstream's look: no brand at all.
  const brand = chosen === '' ? undefined : chosen;

  return { brand, base: loaderPresets[brand ?? 'upstream'] };
};

/**
 * Lays an app's setting on top of the look it would have without one (its `ATOMI_EXPERIENCE_APPS`
 * entry, or the deployment default). An app that sets a `brand` stands alone: that brand's preset
 * plus its own pieces. An app without one keeps the look and changes only its own pieces.
 */
export const applyLoadingScreen = (look: Look, setting?: AppLoadingScreen): Look => {
  if (!setting || (setting.brand === undefined && !hasOverrides(setting.overrides))) {
    return look;
  }

  const { overrides } = setting;
  const { brand, base } = startingPoint(look, setting.brand);
  const merge = (type: LoaderType) => ({ ...base[type], ...overrides[type] });
  const loaders = { page: merge('page'), section: merge('section'), button: merge('button') };

  return {
    ...(brand && { brand }),
    // Upstream's look (no brand, nothing set) sends no loaders at all.
    ...((brand !== undefined || hasOverrides(overrides)) && { loaders }),
  };
};

/**
 * Drops every picture the page's own security headers would block (its `img-src`), so a picture the
 * browser would refuse never leaves a blank box: that type draws its animation instead.
 */
export const dropBlockedImages = (
  look: Look,
  policy: string | undefined,
  onBlocked: (type: LoaderType, source: string) => void
): Look => {
  const { loaders } = look;

  if (!loaders || !loaderTypes.some((type) => loaders[type].image)) {
    return look;
  }

  const allowed = (source: string | undefined) => !source || isImageAllowedByCsp(policy, source);
  const clean = (type: LoaderType) => {
    const { image, ...rest } = loaders[type];

    if (!image) {
      return rest;
    }

    if (!allowed(image.src)) {
      onBlocked(type, image.src);
      return rest;
    }

    return {
      ...rest,
      image: { src: image.src, ...(allowed(image.still) && image.still && { still: image.still }) },
    };
  };

  return {
    ...look,
    loaders: { page: clean('page'), section: clean('section'), button: clean('button') },
  };
};

/** Gives the checked setting of one app, or `undefined`: no app, no setting, or a failed read. */
export type LoadingScreenSource = (appId?: string) => Promise<AppLoadingScreen | undefined>;

const maxRemembered = 500;
const readFailureWarnEveryMs = 60_000;
const maxProblemsShown = 8;
const maxProblemsTextLength = 600;

/**
 * How long a page waits for the lookup. The lookup runs beside the page's own queries (the sign-in
 * experience, the phrases), so this is the most it can ever add, and only if it is the slowest of them.
 * A primary-key read of one key takes a few milliseconds even on a remote database; 150 ms is
 * generous for that and still below what a visitor notices before the loader appears. Past it, the
 * page is served with the default look.
 */
export const loadingScreenReadTimeoutMs = 150;

/**
 * The number of timed-out lookups, still waiting for the database, at which pages stop starting new
 * lookups. A lookup that timed out keeps its connection until the database answers (it cannot be
 * cancelled from here), so this keeps a slow database from handing the pool to loading screen
 * lookups: pages skip the lookup until some answer. It is a threshold checked when a lookup is
 * admitted, not a strict count: lookups that are already running when the fourth one times out may
 * still time out after it. The strict bound is `loadingScreenMaxInFlight`. A healthy database never
 * reaches either.
 */
export const loadingScreenMaxLate = 4;

/**
 * The most lookups in flight at all, timed out or not: a strict bound (the guard for the first
 * 150 ms of an outage, before any lookup has timed out). Next to a pool of 20 connections
 * (`DATABASE_POOL_SIZE`), these lookups can never take more than 8 of them. A healthy lookup lasts a few milliseconds, so 8 at once is about
 * 1,500 page loads a second.
 */
export const loadingScreenMaxInFlight = 8;

/** A bounded text of all problems of one app: a bad setting cannot make the log line grow. */
const summarize = (problems: string[]) => {
  const shown = problems.slice(0, maxProblemsShown).join('; ');
  const more =
    problems.length > maxProblemsShown ? `; and ${problems.length - maxProblemsShown} more` : '';

  return `${shown}${more}`.slice(0, maxProblemsTextLength);
};

type SourceOptions = { timeoutMs?: number; maxInFlight?: number; maxLate?: number };

const timedOut = Symbol('timed out');

/**
 * Wraps a reader of the raw `loadingScreen` value. Nothing here can break or slow down sign-in:
 *
 * - a lookup that takes longer than `timeoutMs`, or fails, gives the default look; a late answer is
 *   dropped. No more than `maxInFlight` lookups ever wait for the database at once (strict), and once
 *   `maxLate` of them have timed out, new lookups are skipped until some answer (a threshold on
 *   admission); the skipped pages get the default look;
 * - a bad value or a bad piece gives the default for that piece, and each app's problems are logged
 *   ONCE until they change or are fixed (never once per page load), with the memory of that bounded
 *   (the oldest app is forgotten first) and each line bounded in length;
 * - a failing or slow database logs once a minute at most.
 */
export const createLoadingScreenSource = (
  read: (appId: string) => Promise<unknown>,
  logger: Logger = consoleLog,
  now: () => number = Date.now,
  {
    timeoutMs = loadingScreenReadTimeoutMs,
    maxInFlight = loadingScreenMaxInFlight,
    maxLate = loadingScreenMaxLate,
  }: SourceOptions = {}
): LoadingScreenSource => {
  const warned = new Map<string, string>();
  // Stateful by nature: when the last read failure was logged, and how many lookups are running.
  // eslint-disable-next-line @silverhand/fp/no-let
  let lastReadFailure = Number.NEGATIVE_INFINITY;
  // eslint-disable-next-line @silverhand/fp/no-let
  let inFlight = 0;
  // eslint-disable-next-line @silverhand/fp/no-let
  let late = 0;

  const warnReadProblem = (why: string) => {
    if (now() - lastReadFailure >= readFailureWarnEveryMs) {
      // eslint-disable-next-line @silverhand/fp/no-mutation
      lastReadFailure = now();
      logger.warn(
        `[loading-screen] could not read the loading screen of an application (${why}), using the default`
      );
    }
  };

  const rememberWarned = (appId: string, text: string) => {
    // The ids come from a cookie, but only an id that has a stored setting ever gets here.
    warned.delete(appId);
    warned.set(appId, text);

    if (warned.size > maxRemembered) {
      const [oldest] = warned.keys();

      if (oldest !== undefined) {
        warned.delete(oldest);
      }
    }
  };

  return async (appId) => {
    if (!appId) {
      return;
    }

    if (inFlight >= maxInFlight || late >= maxLate) {
      warnReadProblem(
        `${late} timed out and ${inFlight} lookups are still waiting for the database`
      );

      return;
    }

    // eslint-disable-next-line @silverhand/fp/no-mutation
    inFlight += 1;
    // eslint-disable-next-line @silverhand/fp/no-let
    let isLate = false;
    const reading = (async () => {
      try {
        return await read(appId);
      } finally {
        // eslint-disable-next-line @silverhand/fp/no-mutation
        inFlight -= 1;

        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        if (isLate) {
          // eslint-disable-next-line @silverhand/fp/no-mutation
          late -= 1;
        }
      }
    })();
    // A late failure must not become an unhandled rejection.
    // eslint-disable-next-line promise/prefer-await-to-then
    reading.catch(async () => null);
    // eslint-disable-next-line @silverhand/fp/no-let
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<typeof timedOut>((resolve) => {
      // eslint-disable-next-line @silverhand/fp/no-mutation
      timer = setTimeout(() => {
        // eslint-disable-next-line @silverhand/fp/no-mutation
        isLate = true;
        // eslint-disable-next-line @silverhand/fp/no-mutation
        late += 1;
        resolve(timedOut);
      }, timeoutMs);
    });

    try {
      const raw = await Promise.race([reading, timeout]);

      if (raw === timedOut) {
        warnReadProblem(`no answer within ${timeoutMs} ms`);

        return;
      }

      const { setting, problems } = checkLoadingScreen(raw);
      const text = summarize(problems);

      if (problems.length === 0) {
        warned.delete(appId);
      } else if (warned.get(appId) !== text) {
        rememberWarned(appId, text);
        logger.warn(
          `[loading-screen] ignoring invalid parts of the loadingScreen setting of application ${show(appId)} (the next layer is used for them): ${text}`
        );
      }

      return setting;
    } catch {
      warnReadProblem('the read failed');
    } finally {
      clearTimeout(timer);
    }
  };
};
