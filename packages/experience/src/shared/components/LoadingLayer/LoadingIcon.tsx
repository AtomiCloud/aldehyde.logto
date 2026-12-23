import classNames from 'classnames';

import LoadingSvg from '@/assets/icons/loading-icon.svg?react';
import seal48 from '@/assets/images/seal-loader-48.webp';
import seal96 from '@/assets/images/seal-loader-96.webp';
import { getExperienceBrand } from '@/shared/utils/experience-brand';

import styles from './index.module.scss';

type IconProps = {
  readonly className?: string;
};

type Props = IconProps & {
  readonly size?: 'inline' | 'section';
};

const UpstreamLoadingIcon = ({ className }: IconProps) => (
  <LoadingSvg className={classNames(styles.upstreamLoadingIcon, className)} />
);

// Ported from nitrite.argon's BrandLoader: the seal bobs while the sea rolls one wavelength.
const wave = (amplitude: number, phase = 0) =>
  Array.from({ length: 8 }, (_, index) => {
    const startX = -12 + phase + index * 6;
    return ` Q${startX + 3} ${index % 2 ? 21 + amplitude : 21 - amplitude} ${startX + 6} 21`;
  }).join('');

const line = `M-12 21${wave(1.6)}`;
const sea = `${line} V24 H-12 Z`;
const back = `M-6 21${wave(1.2, 6)} V24 H-12 Z`;

const SealLoadingIcon = ({ className, size = 'inline' }: Props) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
    focusable="false"
    data-brand-loader={size}
    className={classNames(styles.loadingIcon, className)}
  >
    {size === 'section' && (
      <path
        className={classNames(styles.sea, styles.back)}
        d={back}
        fill="var(--loader-sky)"
        fillOpacity={0.25}
      />
    )}
    <image
      className={styles.seal}
      href={size === 'section' ? seal96 : seal48}
      x="1"
      y="0"
      width="22"
      height="21"
    />
    <g className={styles.sea}>
      <path
        d={sea}
        fill={size === 'section' ? 'var(--loader-sky)' : 'currentColor'}
        fillOpacity={size === 'section' ? 0.45 : 0.2}
      />
      <path
        d={line}
        stroke="currentColor"
        strokeWidth={size === 'section' ? 1.4 : 2}
        strokeLinecap="round"
      />
    </g>
  </svg>
);

const LoadingIcon = (props: Props) =>
  getExperienceBrand() === 'snatcherseal' ? (
    <SealLoadingIcon {...props} />
  ) : (
    <UpstreamLoadingIcon className={props.className} />
  );

export default LoadingIcon;
