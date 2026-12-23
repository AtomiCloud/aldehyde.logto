/**
 * AtomiCloud fork patch: one Logto can serve many apps, so the loader look can also be chosen per
 * app, still at deploy time. `ATOMI_EXPERIENCE_APPS` (JSON) maps a Logto application id to
 * `{ "brand": "lazytax", "loaders": { ... } }`; everything else uses the deployment's default
 * (`ATOMI_EXPERIENCE_BRAND` and `ATOMI_EXPERIENCE_LOADERS`).
 */
import { consoleLog } from '@logto/cli/lib/utils.js';
import {
  type ExperienceBrand,
  type ExperienceLoaders,
  type LoaderType,
  experienceBrands,
} from '@logto/schemas';

import { readExperienceBrand } from './experience-brand.js';
import {
  type LoaderOverrides,
  readExperienceLoaders,
  checkLoaderOverrides,
  parseLoaderOverrides,
  resolveLoaders,
} from './experience-loaders.js';

type Logger = { warn: (message: string) => void };

/** What the page of one app draws; both parts are absent for plain upstream Logto. */
type ExperienceLook = { brand?: ExperienceBrand; loaders?: ExperienceLoaders };

type ExperienceApps = ReadonlyMap<string, ExperienceLook>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const brandNames: ReadonlySet<unknown> = new Set(experienceBrands);

const isBrand = (value: unknown): value is ExperienceBrand => brandNames.has(value);

// Everything quoted in a warning is shortened so it cannot flood the log.
const show = (value: unknown) => JSON.stringify(value).slice(0, 40);

const parseJson = (raw: string): { value?: unknown; problem?: string } => {
  try {
    return { value: JSON.parse(raw) };
  } catch {
    return { problem: 'it is not valid JSON' };
  }
};

const resolveApp = (
  appId: string,
  entry: unknown,
  defaults: { brand?: ExperienceBrand; overrides: LoaderOverrides }
): { look: ExperienceLook; problems: string[] } => {
  if (!isRecord(entry)) {
    return {
      look: { brand: defaults.brand, loaders: resolveLoaders(defaults.brand, defaults.overrides) },
      problems: [`${show(appId)}: expected an object, got ${show(entry)}`],
    };
  }

  // An app with its own brand stands alone: that brand's preset plus its own loaders. An app with
  // only loaders keeps the deployment's brand and loader overrides, with its own on top.
  const hasBrand = 'brand' in entry;
  // Like ATOMI_EXPERIENCE_BRAND: trimmed and case-insensitive; an empty brand means the upstream look.
  const value = typeof entry.brand === 'string' ? entry.brand.trim().toLowerCase() : entry.brand;
  const brandProblem =
    hasBrand && value !== '' && !isBrand(value)
      ? [
          `${show(appId)}.brand: unknown brand ${show(entry.brand)} (known: ${experienceBrands.join(', ')}), using the upstream look`,
        ]
      : [];
  const brand = hasBrand ? (isBrand(value) ? value : undefined) : defaults.brand;
  const own = 'loaders' in entry ? checkLoaderOverrides(entry.loaders) : checkLoaderOverrides({});
  const base: LoaderOverrides = hasBrand ? {} : defaults.overrides;
  const merge = (type: LoaderType) => ({ ...base[type], ...own.overrides[type] });
  const overrides: LoaderOverrides = {
    page: merge('page'),
    section: merge('section'),
    button: merge('button'),
  };

  return {
    look: { brand, loaders: resolveLoaders(brand, overrides) },
    problems: [
      ...brandProblem,
      ...own.problems.map((problem) => `${show(appId)}.loaders ${problem}`),
    ],
  };
};

/**
 * Reads the per-app looks. Bad JSON ignores the whole map; a bad app entry or piece is skipped; both
 * log ONE warning for the variable, and sign-in always carries on with the deployment's default.
 */
export const readExperienceApps = (
  env: Record<string, string | undefined>,
  brand?: ExperienceBrand,
  logger: Logger = consoleLog
): ExperienceApps => {
  const raw = env.ATOMI_EXPERIENCE_APPS?.trim();

  if (!raw) {
    return new Map();
  }

  const warn = (problems: string[]) => {
    logger.warn(
      `[experience-apps] ignoring invalid parts of ATOMI_EXPERIENCE_APPS (the deployment default is used for them): ${problems.join('; ')}`
    );
  };

  const { value: parsed, problem } = parseJson(raw);

  if (problem) {
    warn([problem]);
    return new Map();
  }

  if (!isRecord(parsed)) {
    warn([`expected an object keyed by application id, got ${show(parsed)}`]);
    return new Map();
  }

  const defaults = {
    brand,
    overrides: parseLoaderOverrides(env.ATOMI_EXPERIENCE_LOADERS?.trim() ?? '{}').overrides,
  };
  const apps = Object.entries(parsed).map(([appId, entry]) => ({
    appId,
    ...resolveApp(appId, entry, defaults),
  }));
  const problems = apps.flatMap((app) => app.problems);

  if (problems.length > 0) {
    warn(problems);
  }

  return new Map(apps.map(({ appId, look }) => [appId, look]));
};

/** Everything a deployment decides about the look: its default, and its per-app looks. */
type ExperienceSettings = ExperienceLook & { apps?: ExperienceApps };

export const readExperienceSettings = (
  env: Record<string, string | undefined>,
  logger: Logger = consoleLog
): ExperienceSettings => {
  const brand = readExperienceBrand(env, logger);

  return {
    brand,
    loaders: readExperienceLoaders(env, brand, logger),
    apps: readExperienceApps(env, brand, logger),
  };
};
