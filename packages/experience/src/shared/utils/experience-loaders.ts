import { type LoaderSetting, type LoaderType, loaderPresets } from '@logto/schemas';
import { isObject } from '@silverhand/essentials';

/**
 * The loader to draw in one place. Core sends the resolved choices (brand preset plus the
 * deployment's overrides); without them the page draws upstream Logto's loaders, or the brand's
 * preset if it has one.
 */
export const getLoaderSetting = (type: LoaderType): LoaderSetting => {
  const ssr = isObject(logtoSsr) ? logtoSsr : undefined;

  return ssr?.loaders?.[type] ?? loaderPresets[ssr?.brand ?? 'upstream'][type];
};
