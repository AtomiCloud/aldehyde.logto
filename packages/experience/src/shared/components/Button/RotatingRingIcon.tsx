import Ring from '@/assets/icons/loading-ring.svg?react';
import LoadingIcon from '@/shared/components/LoadingLayer/LoadingIcon';
import { getLoaderSetting } from '@/shared/utils/experience-loaders';

import RotatingRingIconStyles from './RotatingRingIcon.module.scss';

// The ring is 21x20 inside the 24px slot that social, passkey and avatar controls reserve, and
// upstream's own ring spot is sized from its 32px spinner. Every look keeps that shape, scaled.
const round = (value: number) => Math.round(value * 10) / 10;

// Social, passkey and avatar controls already share this entry point.
const RotatingRingIcon = () => {
  const { animation, size, image } = getLoaderSetting('button');
  const slot = animation === 'upstream' ? 32 : 24;
  const box = { width: round((size * 21) / slot), height: round((size * 20) / slot) };

  return animation === 'upstream' && !image ? (
    <Ring className={RotatingRingIconStyles.icon} {...box} />
  ) : (
    <LoadingIcon type="button" {...box} />
  );
};

export default RotatingRingIcon;
