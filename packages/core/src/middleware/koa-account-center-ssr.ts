import { type AccountCenterSsrData } from '@logto/schemas';
import { trySafe } from '@silverhand/essentials';
import type { MiddlewareType } from 'koa';

import type Libraries from '#src/tenants/Libraries.js';
import { readAccountLinkConfig } from '#src/utils/account-link-config.js';
import { readExperienceBrand } from '#src/utils/experience-brand.js';
import { readExperienceLoaders } from '#src/utils/experience-loaders.js';

import { type WithI18nContext } from './koa-i18next.js';

/**
 * Placeholder for account center SSR data injection. The value should be kept in sync with
 * {@link file://./../../../account/index.html}.
 */
const accountCenterSsrPlaceholder = '"__LOGTO_ACCOUNT_CENTER_SSR__"';

/**
 * Create a middleware to prefetch sign-in experience color/theme data and inject it into the
 * account center HTML response for theme flash prevention.
 *
 * Conditions for injection:
 * - The response body should be a string after the middleware chain (calling `next()`).
 * - The SSR placeholder string should be present in the response body.
 */

export default function koaAccountCenterSsr<StateT, ContextT extends WithI18nContext>(
  libraries: Libraries,
  brand = readExperienceBrand(process.env),
  loaders = readExperienceLoaders(process.env, brand),
  accountLink = readAccountLinkConfig(process.env)
): MiddlewareType<StateT, ContextT> {
  return async (ctx, next) => {
    await next();

    if (typeof ctx.body !== 'string' || !ctx.body.includes(accountCenterSsrPlaceholder)) {
      return;
    }

    const signInExperience = await trySafe(
      libraries.signInExperiences.getAccountCenterSsrSignInExperience()
    );

    if (accountLink) {
      // The page is opened with a secret in its address
      ctx.set('Referrer-Policy', 'no-referrer');
      ctx.set('Cache-Control', 'no-store');
    }

    // With `ACCOUNT_LINK_ONLY` the page has to know it, also without its colours
    if (!signInExperience && !accountLink) {
      return;
    }

    ctx.body = ctx.body.replace(
      accountCenterSsrPlaceholder,
      `Object.freeze(${JSON.stringify({
        ...(brand && { brand }),
        ...(loaders && { loaders }),
        ...(accountLink && {
          accountLink: { target: accountLink.target, returnUrl: accountLink.returnUrl },
        }),
        signInExperience: { data: signInExperience },
      } satisfies AccountCenterSsrData)})`
    );
  };
}
