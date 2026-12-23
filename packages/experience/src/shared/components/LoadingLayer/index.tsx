import { type LoaderAnimation, type LoaderType } from '@logto/schemas';
import classNames from 'classnames';
import { type CSSProperties } from 'react';

import DynamicT from '@/shared/components/DynamicT';
import { getLoaderSetting } from '@/shared/utils/experience-loaders';
import { useIsLoaderImageFailed } from '@/shared/utils/loader-image';

import LoadingIcon from './LoadingIcon';
import LoadingMask from './LoadingMask';
import styles from './index.module.scss';

export { default as LoadingIcon } from './LoadingIcon';
export { default as LoadingMask } from './LoadingMask';

// Styles may also set CSS variables, such as the page loader's `--loader-size`.
type LoaderStyle = CSSProperties & Readonly<Record<`--${string}`, string>>;

export const LoadingStatus = ({
  className,
  size = 'inline',
  type = size === 'section' ? 'section' : 'button',
  style,
}: {
  readonly className?: string;
  readonly size?: 'inline' | 'section';
  /** Which loader setting to draw; defaults to `section` for the section size, else `button`. */
  readonly type?: LoaderType;
  readonly style?: LoaderStyle;
}) => (
  <div role="status" className={classNames(styles.status, className)} style={style}>
    <LoadingIcon type={type} />
    <span className={styles.visuallyHidden}>
      <DynamicT forKey="account_center.sessions.loading" />
    </span>
  </div>
);

// Upstream's dark rounded tile, a round tile for the drawn looks, and none for Wisp, who is a
// round badge of their own.
const containers: Record<LoaderAnimation, string | undefined> = {
  upstream: styles.container,
  seal: styles.brandContainer,
  butterfly: styles.brandContainer,
  wisp: undefined,
};

export const LoadingIconWithContainer = () => {
  const { animation, size, image } = getLoaderSetting('page');
  // An app's own picture needs no tile; if it fails to load, the animation brings its own.
  const isImageFailed = useIsLoaderImageFailed(image?.src);
  const isImageShown = Boolean(image) && !isImageFailed;

  return (
    <LoadingStatus
      type="page"
      size="section"
      className={isImageShown ? undefined : containers[animation]}
      style={{ '--loader-size': `${size}px` }}
    />
  );
};

const LoadingLayer = () => (
  <LoadingMask>
    <LoadingIconWithContainer />
  </LoadingMask>
);

export default LoadingLayer;
