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
  type ExperienceBrand,
  type LoaderAnimation,
  type LoaderType,
} from '@logto/schemas';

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

/**
 * The custom data as this page last knew it, with only its `loadingScreen` key taken from what the
 * server stored: the object, `null` (a reset stores `null`, it does not delete the key), or absent.
 */
export const customDataWithStoredLoadingScreen = (
  customData: Record<string, unknown>,
  stored: Record<string, unknown>
): Record<string, unknown> => {
  const others = Object.fromEntries(
    Object.entries(customData).filter(([key]) => key !== loadingScreenKey)
  );

  return loadingScreenKey in stored
    ? { ...others, [loadingScreenKey]: stored[loadingScreenKey] }
    : others;
};

export const customDataChangedMessage =
  'The custom data of this application was changed somewhere else since you opened this page, so your edit of the custom data was not saved. Your other settings were saved. Reload the page to see the latest custom data, then make your edit again.';

type SettingsSaveResult<App> =
  | { status: 'saved'; app: App }
  /** The ordinary settings are saved, but the custom data was changed elsewhere: it is not replaced. */
  | { status: 'custom-data-changed' };

/**
 * The settings form's Save, in an order that keeps a failure easy to understand: the ordinary
 * settings go first, and the person's custom data edit (if any) only after they were accepted. So a
 * refused ordinary setting (the common failure) saves nothing at all and can be retried as it is. If
 * the custom data is then found changed elsewhere (`isConflict`), the ordinary settings are already
 * saved and the result says so. `replaceCustomData` is left out when the box was not edited.
 */
export const saveOrdinaryThenCustomData = async <
  App extends { customData: Record<string, unknown> },
>(
  saveOrdinary: () => Promise<App>,
  replaceCustomData: (() => Promise<Record<string, unknown>>) | undefined,
  isConflict: (error: unknown) => boolean
): Promise<SettingsSaveResult<App>> => {
  const app = await saveOrdinary();

  if (!replaceCustomData) {
    return { status: 'saved', app };
  }

  try {
    return { status: 'saved', app: { ...app, customData: await replaceCustomData() } };
  } catch (error) {
    if (isConflict(error)) {
      return { status: 'custom-data-changed' };
    }

    throw error;
  }
};
