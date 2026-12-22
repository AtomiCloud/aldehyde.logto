import Ring from '@/assets/icons/loading-ring.svg?react';
import LoadingIcon from '@/shared/components/LoadingLayer/LoadingIcon';
import { getExperienceBrand } from '@/shared/utils/experience-brand';

import RotatingRingIconStyles from './RotatingRingIcon.module.scss';

// Social, passkey and avatar controls already share this entry point.
const RotatingRingIcon = () =>
  getExperienceBrand() ? (
    <LoadingIcon className={RotatingRingIconStyles.brandIcon} />
  ) : (
    <Ring className={RotatingRingIconStyles.icon} />
  );

export default RotatingRingIcon;
