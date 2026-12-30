import { type LocalePhrase } from '@logto/phrases-experience';

import { type SignInExperience } from '../db-entries/index.js';

import { type FullSignInExperience } from './sign-in-experience.js';
import { type Theme } from './theme.js';

/**
 * AtomiCloud fork: the products that have their own sign-in loader and busy-button look. Core reads
 * the choice from `ATOMI_EXPERIENCE_BRAND`; without one, the pages look like upstream Logto.
 */
export const experienceBrands = Object.freeze(['snatcherseal', 'lazytax'] as const);

export type ExperienceBrand = (typeof experienceBrands)[number];

/** Where a loader is drawn: the full-page overlay, a section of a page, or inside a control. */
export const loaderTypes = Object.freeze(['page', 'section', 'button'] as const);

export type LoaderType = (typeof loaderTypes)[number];

export const loaderAnimations = Object.freeze(['upstream', 'seal', 'wisp', 'butterfly'] as const);

export type LoaderAnimation = (typeof loaderAnimations)[number];

/** The allowed `size` of a loader, in whole pixels. */
export const loaderSizeRange = Object.freeze({ min: 12, max: 240 });

/**
 * A picture an app brings itself, drawn through an `<img>`: `src` is a checked https URL (animated
 * WebP, GIF, SVG or PNG), `still` an optional still for visitors who ask for reduced motion.
 * It is drawn in place of the `animation`, which stays as the drawing if the picture fails to load.
 */
export type LoaderImage = { src: string; still?: string };

export type LoaderSetting = { animation: LoaderAnimation; size: number; image?: LoaderImage };

export type ExperienceLoaders = Readonly<Record<LoaderType, Readonly<LoaderSetting>>>;

/**
 * The loaders each brand draws, and what plain upstream Logto draws (`upstream`). Sizes are the
 * drawing's diameter in pixels. The upstream and SnatcherSeal rows reproduce today's pixels exactly.
 */
export const loaderPresets: Readonly<Record<ExperienceBrand | 'upstream', ExperienceLoaders>> =
  Object.freeze({
    upstream: {
      page: { animation: 'upstream', size: 32 },
      section: { animation: 'upstream', size: 32 },
      button: { animation: 'upstream', size: 32 },
    },
    snatcherseal: {
      page: { animation: 'seal', size: 48 },
      section: { animation: 'seal', size: 48 },
      button: { animation: 'seal', size: 24 },
    },
    lazytax: {
      page: { animation: 'wisp', size: 96 },
      section: { animation: 'wisp', size: 64 },
      button: { animation: 'butterfly', size: 24 },
    },
  });

/**
 * The server-side rendering data type for **experience**.
 */
export type SsrData = {
  brand?: ExperienceBrand;
  loaders?: ExperienceLoaders;
  signInExperience: {
    appId?: string;
    organizationId?: string;
    uiLocales?: string;
    theme?: Theme;
    data: FullSignInExperience;
  };
  phrases: {
    lng: string;
    data: LocalePhrase;
  };
};

/**
 * The server-side rendering data type for **account center**. Only sign-in experience color/theme
 * data is needed for theme flash prevention.
 */
export type AccountCenterSsrSignInExperience = Pick<SignInExperience, 'color'>;

export type AccountCenterSsrData = {
  brand?: ExperienceBrand;
  loaders?: ExperienceLoaders;
  /**
   * AtomiCloud fork: only this provider can be connected, and the page goes to `returnUrl` at the
   * end. Everything else of the account center is closed.
   */
  accountLink?: { target: string; returnUrl: string };
  signInExperience: {
    data?: AccountCenterSsrSignInExperience;
  };
};

/**
 * Variable placeholder for **experience** server-side rendering. The value should be replaced by
 * the server.
 *
 * CAUTION: The value should be kept in sync with {@link file://./../../../experience/src/index.html}.
 *
 * @see {@link SsrData} for the data structure to replace the placeholders.
 */
export const ssrPlaceholder = '"__LOGTO_SSR__"';
