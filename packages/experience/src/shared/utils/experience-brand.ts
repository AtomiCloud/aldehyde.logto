import { type ExperienceBrand } from '@logto/schemas';
import { isObject } from '@silverhand/essentials';

/** The product whose loaders and busy buttons to draw; undefined draws upstream Logto's. */
export const getExperienceBrand = (): ExperienceBrand | undefined =>
  isObject(logtoSsr) ? logtoSsr.brand : undefined;
