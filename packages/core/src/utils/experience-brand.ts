/**
 * AtomiCloud fork patch: which product's loader and busy-button look the sign-in and account pages
 * use. Set `ATOMI_EXPERIENCE_BRAND` per deployment; unset or empty means plain upstream Logto.
 */
import { consoleLog } from '@logto/cli/lib/utils.js';
import { type ExperienceBrand, experienceBrands } from '@logto/schemas';

type Logger = { warn: (message: string) => void };

/** An unknown value never breaks sign-in: it logs one warning and falls back to upstream's look. */
export const readExperienceBrand = (
  env: Record<string, string | undefined>,
  logger: Logger = consoleLog
): ExperienceBrand | undefined => {
  const value = env.ATOMI_EXPERIENCE_BRAND?.trim().toLowerCase();

  if (!value) {
    return;
  }

  const brand = experienceBrands.find((name) => name === value);

  if (!brand) {
    logger.warn(
      `[experience-brand] unknown ATOMI_EXPERIENCE_BRAND "${value}" (known: ${experienceBrands.join(', ')}): using the upstream look`
    );
  }

  return brand;
};
