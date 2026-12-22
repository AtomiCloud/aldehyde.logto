import { type LocalePhrase } from '@logto/phrases-experience';

import { type SignInExperience } from '../db-entries/index.js';

import { type FullSignInExperience } from './sign-in-experience.js';
import { type Theme } from './theme.js';

/**
 * AtomiCloud fork: the products that have their own sign-in loader and busy-button look. Core reads
 * the choice from `ATOMI_EXPERIENCE_BRAND`; without one, the pages look like upstream Logto.
 */
export const experienceBrands = Object.freeze(['snatcherseal'] as const);

export type ExperienceBrand = (typeof experienceBrands)[number];

/**
 * The server-side rendering data type for **experience**.
 */
export type SsrData = {
  brand?: ExperienceBrand;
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
  signInExperience: {
    data: AccountCenterSsrSignInExperience;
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
