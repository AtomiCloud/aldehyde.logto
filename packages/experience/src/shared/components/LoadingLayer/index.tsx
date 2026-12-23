import classNames from 'classnames';

import DynamicT from '@/shared/components/DynamicT';
import { getExperienceBrand } from '@/shared/utils/experience-brand';

import LoadingIcon from './LoadingIcon';
import LoadingMask from './LoadingMask';
import styles from './index.module.scss';

export { default as LoadingIcon } from './LoadingIcon';
export { default as LoadingMask } from './LoadingMask';

export const LoadingStatus = ({
  className,
  size = 'inline',
}: {
  readonly className?: string;
  readonly size?: 'inline' | 'section';
}) => (
  <div role="status" className={classNames(styles.status, className)}>
    <LoadingIcon size={size} />
    <span className={styles.visuallyHidden}>
      <DynamicT forKey="account_center.sessions.loading" />
    </span>
  </div>
);

export const LoadingIconWithContainer = () => (
  <LoadingStatus
    className={getExperienceBrand() ? styles.brandContainer : styles.container}
    size="section"
  />
);

const LoadingLayer = () => (
  <LoadingMask>
    <LoadingIconWithContainer />
  </LoadingMask>
);

export default LoadingLayer;
