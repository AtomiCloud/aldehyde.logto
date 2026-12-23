/**
 * AtomiCloud fork patch: which loader animation and size the sign-in and account pages draw for
 * each place a loader appears. The brand picks a preset; `ATOMI_EXPERIENCE_LOADERS` (JSON) overrides
 * it per type and per key. Only the resolved, checked values ever reach the page.
 */
import { consoleLog } from '@logto/cli/lib/utils.js';
import {
  type ExperienceBrand,
  type ExperienceLoaders,
  type LoaderAnimation,
  type LoaderImage,
  type LoaderSetting,
  type LoaderType,
  checkLoaderImageUrl,
  loaderAnimations,
  loaderPresets,
  loaderSizeRange,
  loaderTypes,
} from '@logto/schemas';

type Logger = { warn: (message: string) => void };

type Override = Partial<LoaderSetting>;

type Parsed = { overrides: Partial<Record<LoaderType, Override>>; problems: string[] };

const typeNames: ReadonlySet<unknown> = new Set(loaderTypes);
const animationNames: ReadonlySet<unknown> = new Set(loaderAnimations);

const isType = (value: string): value is LoaderType => typeNames.has(value);

const isAnimation = (value: unknown): value is LoaderAnimation => animationNames.has(value);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isSize = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= loaderSizeRange.min &&
  value <= loaderSizeRange.max;

// Everything quoted in a warning comes from JSON, and is shortened so it cannot flood the log.
const show = (value: unknown) => JSON.stringify(value).slice(0, 40);

const parseJson = (raw: string): { value?: unknown; problem?: string } => {
  try {
    return { value: JSON.parse(raw) };
  } catch {
    return { problem: 'it is not valid JSON' };
  }
};

/** Whether a setting may carry `image`: only the per-app setting does, never the deployment env. */
type CheckOptions = { allowImage?: boolean };

/** Checks `{ src, still? }`. A bad `src` drops the picture; a bad `still` drops only the still. */
const parseImage = (
  type: LoaderType,
  value: unknown
): { image?: LoaderImage; problems: string[] } => {
  if (!isRecord(value)) {
    return { problems: [`${type}.image: expected an object, got ${show(value)}`] };
  }

  const source = checkLoaderImageUrl(value.src);
  const still = 'still' in value ? checkLoaderImageUrl(value.still) : undefined;
  const unknownKeys = Object.keys(value).filter((key) => key !== 'src' && key !== 'still');

  return {
    ...(source.url && { image: { src: source.url, ...(still?.url && { still: still.url }) } }),
    problems: [
      ...(source.problem ? [`${type}.image.src: ${source.problem}, the picture is not used`] : []),
      ...(source.url && still?.problem
        ? [`${type}.image.still: ${still.problem}, no still is used`]
        : []),
      ...unknownKeys.map((key) => `${type}.image: unknown key ${show(key)}`),
    ],
  };
};

const parseSetting = (
  type: LoaderType,
  setting: unknown,
  { allowImage = false }: CheckOptions = {}
): { override: Override; problems: string[] } => {
  if (!isRecord(setting)) {
    return { override: {}, problems: [`${type}: expected an object, got ${show(setting)}`] };
  }

  const picture = allowImage && 'image' in setting ? parseImage(type, setting.image) : undefined;

  return {
    override: {
      ...(isAnimation(setting.animation) && { animation: setting.animation }),
      ...(isSize(setting.size) && { size: setting.size }),
      ...(picture?.image && { image: picture.image }),
    },
    problems: Object.entries(setting).flatMap(([key, value]) => {
      if (key === 'image' && allowImage) {
        return picture?.problems ?? [];
      }

      if (key === 'animation') {
        return isAnimation(value) ? [] : [`${type}.animation: unknown animation ${show(value)}`];
      }

      if (key === 'size') {
        return isSize(value)
          ? []
          : [
              `${type}.size: ${show(value)} is not a whole number from ${loaderSizeRange.min} to ${loaderSizeRange.max}`,
            ];
      }

      return [`${type}: unknown key ${show(key)}`];
    }),
  };
};

/** Checks an already-parsed value as per-type overrides; bad pieces become problems. */
export const checkLoaderOverrides = (value: unknown, options: CheckOptions = {}): Parsed => {
  if (!isRecord(value)) {
    return {
      overrides: {},
      problems: [`expected an object keyed by loader type, got ${show(value)}`],
    };
  }

  const parsed = Object.entries(value).map(([type, setting]) =>
    isType(type)
      ? { type, ...parseSetting(type, setting, options) }
      : { type: undefined, override: {}, problems: [`unknown loader type ${show(type)}`] }
  );

  return {
    overrides: Object.fromEntries(
      parsed.flatMap(({ type, override }) => (type ? [[type, override]] : []))
    ),
    problems: parsed.flatMap(({ problems }) => problems),
  };
};

export const parseLoaderOverrides = (raw: string): Parsed => {
  const { value, problem } = parseJson(raw);

  return problem ? { overrides: {}, problems: [problem] } : checkLoaderOverrides(value);
};

export type LoaderOverrides = Parsed['overrides'];

/**
 * The preset of a brand (upstream's when there is none) with the overrides on top. `undefined` for
 * plain upstream Logto: no brand and nothing overridden.
 */
export const resolveLoaders = (
  brand: ExperienceBrand | undefined,
  overrides: LoaderOverrides
): ExperienceLoaders | undefined => {
  const preset = loaderPresets[brand ?? 'upstream'];
  const isOverridden = Object.values(overrides).some(
    (override) => Object.keys(override).length > 0
  );

  if (!brand && !isOverridden) {
    return;
  }

  const resolve = (type: LoaderType): LoaderSetting => ({ ...preset[type], ...overrides[type] });

  return { page: resolve('page'), section: resolve('section'), button: resolve('button') };
};

/**
 * Resolves the loaders for a deployment. Returns `undefined` for plain upstream Logto: no brand and
 * no usable override. Anything invalid is skipped with ONE warning for the whole variable, and that
 * piece keeps the preset's value, so a typo never breaks sign-in.
 */
export const readExperienceLoaders = (
  env: Record<string, string | undefined>,
  brand?: ExperienceBrand,
  logger: Logger = consoleLog
): ExperienceLoaders | undefined => {
  const raw = env.ATOMI_EXPERIENCE_LOADERS?.trim();

  if (!raw) {
    return resolveLoaders(brand, {});
  }

  const { overrides, problems } = parseLoaderOverrides(raw);

  if (problems.length > 0) {
    logger.warn(
      `[experience-loaders] ignoring invalid parts of ATOMI_EXPERIENCE_LOADERS (those keep the ${brand ?? 'upstream'} preset): ${problems.join('; ')}`
    );
  }

  return resolveLoaders(brand, overrides);
};
