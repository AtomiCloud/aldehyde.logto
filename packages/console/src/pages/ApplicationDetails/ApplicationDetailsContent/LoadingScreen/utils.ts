/**
 * AtomiCloud fork: pure helpers of the "Loading screen" section (form state <-> `customData.loadingScreen`).
 * Only keys the user set are sent, and only the `loadingScreen` key, never other custom data.
 */
import {
  checkLoaderImageUrl,
  experienceBrands,
  loaderAnimations,
  loaderPresets,
  loaderSizeRange,
  loaderTypes,
  loadingScreenKey,
  type ApplicationResponse,
  type ExperienceBrand,
  type LoaderAnimation,
  type LoaderType,
} from '@logto/schemas';
import { type DeepPartial } from '@silverhand/essentials';

/** `''` = look default (key absent), `image` = the app's own picture. */
export type AnimationChoice = '' | LoaderAnimation | 'image';

export type LoaderForm = {
  animation: AnimationChoice;
  /** The animation drawn if the own picture fails to load (only with `animation: 'image'`). */
  fallback: LoaderAnimation | '';
  /** Raw text of the size input; blank = look default. */
  size: string;
  src: string;
  still: string;
};

export type LoadingScreenForm = {
  /** `default` = key absent (deployment default); `upstream` = `""`. */
  brand: 'default' | 'upstream' | ExperienceBrand;
  loaders: Record<LoaderType, LoaderForm>;
};

const emptyLoaderForm = (): LoaderForm => ({
  animation: '',
  fallback: '',
  size: '',
  src: '',
  still: '',
});

export const emptyForm = (): LoadingScreenForm => ({
  brand: 'default',
  loaders: { page: emptyLoaderForm(), section: emptyLoaderForm(), button: emptyLoaderForm() },
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && Boolean(value) && !Array.isArray(value);

const isIntegerInRange = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= loaderSizeRange.min &&
  value <= loaderSizeRange.max;

const animations = new Set<string>(loaderAnimations);
const brands = new Set<string>(experienceBrands);

const isAnimation = (value: unknown): value is LoaderAnimation =>
  typeof value === 'string' && animations.has(value);

const isBrand = (value: unknown): value is ExperienceBrand =>
  typeof value === 'string' && brands.has(value);

/**
 * The brand a stored value means, read exactly as core reads it: trimmed and case-insensitive, an
 * empty one is upstream Logto's look, an unknown one is ignored (the deployment decides).
 */
export const normalizeBrand = (raw: unknown): LoadingScreenForm['brand'] => {
  const name = typeof raw === 'string' ? raw.trim().toLowerCase() : raw;

  return name === '' ? 'upstream' : isBrand(name) ? name : 'default';
};

const readLoader = (raw: unknown): LoaderForm => {
  if (!isRecord(raw)) {
    return emptyLoaderForm();
  }

  const animation = isAnimation(raw.animation) ? raw.animation : '';
  const size = isIntegerInRange(raw.size) ? String(raw.size) : '';
  const src = isRecord(raw.image) ? checkLoaderImageUrl(raw.image.src).url : undefined;
  const still =
    src !== undefined && isRecord(raw.image) ? checkLoaderImageUrl(raw.image.still).url : undefined;

  return src === undefined
    ? { animation, fallback: '', size, src: '', still: '' }
    : { animation: 'image', fallback: animation, size, src, still: still ?? '' };
};

/** Reads the form state out of `customData`. Anything that does not pass the checks is ignored. */
export const formFromCustomData = (customData: unknown): LoadingScreenForm => {
  const form = emptyForm();
  const raw = isRecord(customData) ? customData.loadingScreen : undefined;

  if (!isRecord(raw)) {
    return form;
  }

  return {
    brand: normalizeBrand(raw.brand),
    loaders: {
      page: readLoader(raw.page),
      section: readLoader(raw.section),
      button: readLoader(raw.button),
    },
  };
};

type LoaderErrors = { size?: string; src?: string; still?: string };

const sizeProblem = `Size must be a whole number from ${loaderSizeRange.min} to ${loaderSizeRange.max}.`;

const parseSize = (text: string): number | undefined => {
  const trimmed = text.trim();

  return /^\d+$/.test(trimmed) && isIntegerInRange(Number(trimmed)) ? Number(trimmed) : undefined;
};

const validateLoader = (loader: LoaderForm): LoaderErrors => {
  const src = loader.animation === 'image' ? checkLoaderImageUrl(loader.src).problem : undefined;
  const still =
    loader.animation === 'image' && loader.still.trim() !== ''
      ? checkLoaderImageUrl(loader.still).problem
      : undefined;
  const size =
    loader.size.trim() !== '' && parseSize(loader.size) === undefined ? sizeProblem : undefined;

  return { ...(size && { size }), ...(src && { src }), ...(still && { still }) };
};

export const validateForm = (form: LoadingScreenForm): Record<LoaderType, LoaderErrors> => ({
  page: validateLoader(form.loaders.page),
  section: validateLoader(form.loaders.section),
  button: validateLoader(form.loaders.button),
});

export const hasErrors = (errors: Record<LoaderType, LoaderErrors>): boolean =>
  loaderTypes.some((type) => Object.keys(errors[type]).length > 0);

const loaderPayload = (loader: LoaderForm): Record<string, unknown> | undefined => {
  const size = parseSize(loader.size);
  const image =
    loader.animation === 'image'
      ? {
          src: checkLoaderImageUrl(loader.src).url,
          ...(loader.still.trim() === '' ? {} : { still: checkLoaderImageUrl(loader.still).url }),
        }
      : undefined;
  const animation = loader.animation === 'image' ? loader.fallback : loader.animation;
  const payload = {
    ...(animation !== '' && { animation }),
    ...(size !== undefined && { size }),
    ...(image?.src !== undefined && { image }),
  };

  return Object.keys(payload).length > 0 ? payload : undefined;
};

/**
 * The value to PATCH as `{ loadingScreen: <value> }`: only the keys that are set, or `null` (unset)
 * when nothing is. The form must be valid; invalid pieces are left out.
 */
export const payloadFromForm = (form: LoadingScreenForm): Record<string, unknown> | undefined => {
  const payload = {
    ...(form.brand === 'upstream' && { brand: '' }),
    ...(form.brand !== 'upstream' && form.brand !== 'default' && { brand: form.brand }),
    ...Object.fromEntries(
      loaderTypes.flatMap((type) => {
        const loader = loaderPayload(form.loaders[type]);
        return loader ? [[type, loader]] : [];
      })
    ),
  };

  return Object.keys(payload).length > 0 ? payload : undefined;
};

/** The request body of the PATCH: always only the `loadingScreen` key. */
export const requestBody = (form: LoadingScreenForm) => ({
  // `null` (never `undefined`, which JSON drops) is how core is told to unset the loading screen.

  loadingScreen: payloadFromForm(form) ?? null,
});

export const isSameForm = (left: LoadingScreenForm, right: LoadingScreenForm): boolean =>
  JSON.stringify(left) === JSON.stringify(right);

/**
 * The settings form keeps the app's custom data as JSON text and saves it in replace mode, so after
 * this section saves, that text must carry the same `loadingScreen` or its next Save would wipe it.
 * Sets (or, with `undefined`, removes) only the `loadingScreen` key and keeps the other keys and their
 * order. Returns `undefined` when the text is not a JSON object (the caller leaves it alone).
 */
export const customDataTextWithLoadingScreen = (
  text: string | undefined,
  value?: Record<string, unknown>
): string | undefined => {
  try {
    const parsed: unknown = JSON.parse(text?.trim() ? text : '{}');

    if (!isRecord(parsed)) {
      return undefined;
    }

    const others = Object.fromEntries(
      Object.entries(parsed).filter(([key]) => key !== loadingScreenKey)
    );
    // An existing key keeps its place; a new one goes last.
    const next =
      value !== undefined && loadingScreenKey in parsed
        ? Object.fromEntries(
            Object.entries(parsed).map(([key, old]) => [
              key,
              key === loadingScreenKey ? value : old,
            ])
          )
        : { ...others, ...(value !== undefined && { [loadingScreenKey]: value }) };

    return JSON.stringify(next, null, 2);
  } catch {
    return undefined;
  }
};

type PreviewLook = {
  /** `undefined`: the deployment decides (no brand is chosen and no animation is set here). */
  animation?: LoaderAnimation;
  /** `undefined`: the deployment decides. */
  size?: number;
  src?: string;
  still?: string;
};

/**
 * What visitors really get for one loader type, as far as this page can know it. An app with a
 * brand stands alone: that brand's preset plus the app's own pieces. An app without a brand keeps
 * the look the deployment gives it (the deployment default, or an entry for this app in
 * ATOMI_EXPERIENCE_APPS), which only the deployment knows: a piece that is not set here stays
 * `undefined`, and the preview says so instead of showing upstream's look.
 */
export const resolvePreview = (type: LoaderType, form: LoadingScreenForm): PreviewLook => {
  const preset = form.brand === 'default' ? undefined : loaderPresets[form.brand][type];
  const loader = form.loaders[type];
  const own = loader.animation === 'image' ? loader.fallback : loader.animation;
  const animation = own === '' ? preset?.animation : own;
  const size = parseSize(loader.size) ?? preset?.size;
  const src = loader.animation === 'image' ? checkLoaderImageUrl(loader.src).url : undefined;
  const still = src && loader.still.trim() ? checkLoaderImageUrl(loader.still).url : undefined;

  return {
    ...(animation && { animation }),
    ...(size !== undefined && { size }),
    ...(src && { src }),
    ...(still && { still }),
  };
};

const sortedJson = (value: unknown): string =>
  JSON.stringify(value, (_key, inner: unknown) =>
    isRecord(inner)
      ? Object.fromEntries(
          Object.entries(inner)
            .slice()
            .sort(([left], [right]) => left.localeCompare(right))
        )
      : inner
  );

/** Whether two custom data objects hold the same thing, whatever the key order. */
export const isSameCustomData = (left: unknown, right: unknown): boolean =>
  sortedJson(left) === sortedJson(right);

/** The custom data as this page last knew it, with only its `loadingScreen` key set (or removed). */
export const customDataWithLoadingScreen = (
  customData: Record<string, unknown>,
  value?: Record<string, unknown> | undefined
): Record<string, unknown> => {
  const others = Object.fromEntries(
    Object.entries(customData).filter(([key]) => key !== loadingScreenKey)
  );

  return value ? { ...others, [loadingScreenKey]: value } : others;
};

/**
 * The settings form saves custom data by REPLACING it, so it may only send it when the person edited
 * that box (anything else could carry a stale copy of another session's keys). Drops `customData`
 * from the payload otherwise.
 */
export const withoutUneditedCustomData = (
  payload: DeepPartial<ApplicationResponse>,
  isCustomDataEdited: boolean
): DeepPartial<ApplicationResponse> => {
  const { customData, ...rest } = payload;

  return isCustomDataEdited ? payload : rest;
};

export const customDataChangedMessage =
  'The custom data of this application was changed somewhere else since you opened this page. Nothing was saved. Reload the page to see the latest custom data, then make your edit again.';

/**
 * For the settings form's Save: the stored application if its custom data differs from what this
 * page last knew (another session changed it), else `undefined`.
 */
export const findCustomDataChangedElsewhere = async <App extends { customData: unknown }>(
  readApplication: () => Promise<App>,
  baseline: Record<string, unknown>
): Promise<App | undefined> => {
  const stored = await readApplication();

  return isSameCustomData(stored.customData, baseline) ? undefined : stored;
};
