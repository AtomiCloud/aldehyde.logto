import Ring from '@/assets/icons/loading-ring.svg?react';
import LoadingIcon from '@/shared/components/LoadingLayer/LoadingIcon';

import RotatingRingIconStyles from './RotatingRingIcon.module.scss';

export const UpstreamRotatingRingIcon = () => <Ring className={RotatingRingIconStyles.icon} />;

// Social, passkey and avatar controls already share this entry point.
const RotatingRingIcon = () => <LoadingIcon className={RotatingRingIconStyles.brandIcon} />;

export default RotatingRingIcon;
