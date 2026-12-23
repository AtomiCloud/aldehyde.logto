import { type LoaderAnimation, type LoaderType } from '@logto/schemas';
import classNames from 'classnames';

import LoadingSvg from '@/assets/icons/loading-icon.svg?react';
import butterflyStill from '@/assets/images/butterfly-loader-still.webp';
import butterfly from '@/assets/images/butterfly-loader.webp';
import seal48 from '@/assets/images/seal-loader-48.webp';
import seal96 from '@/assets/images/seal-loader-96.webp';
import wispStill from '@/assets/images/wisp-loader-still.webp';
import wisp from '@/assets/images/wisp-loader.webp';
import { getExperienceBrand } from '@/shared/utils/experience-brand';
import { getLoaderSetting } from '@/shared/utils/experience-loaders';
import { useLoaderImageStatus } from '@/shared/utils/loader-image';

import ImageLoadingIcon from './ImageLoadingIcon';
import styles from './index.module.scss';

type IconProps = {
  readonly className?: string;
  readonly width: number;
  readonly height: number;
};

type Props = {
  readonly className?: string;
  /** Which loader setting to draw. Defaults to the one for controls and inline spots. */
  readonly type?: LoaderType;
  /** Overrides the drawing's box, for spots that keep a different shape (the 21x20 ring). */
  readonly width?: number;
  readonly height?: number;
};

const UpstreamLoadingIcon = ({ className, width, height }: IconProps) => (
  <LoadingSvg
    width={width}
    height={height}
    className={classNames(styles.upstreamLoadingIcon, className)}
  />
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

// The seal has a detailed drawing (second wave, bigger portrait) for large sizes.
const detailedFrom = 40;

const SealLoadingIcon = ({ className, width, height }: IconProps) => {
  const isDetailed = Math.min(width, height) >= detailedFrom;

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      width={width}
      height={height}
      aria-hidden="true"
      focusable="false"
      data-brand-loader={isDetailed ? 'section' : 'inline'}
      className={classNames(styles.loadingIcon, className)}
    >
      {isDetailed && (
        <path
          className={classNames(styles.sea, styles.back)}
          d={back}
          fill="var(--loader-sky)"
          fillOpacity={0.25}
        />
      )}
      <image
        className={styles.seal}
        href={isDetailed ? seal96 : seal48}
        x="1"
        y="0"
        width="22"
        height="21"
      />
      <g className={styles.sea}>
        <path
          d={sea}
          fill={isDetailed ? 'var(--loader-sky)' : 'currentColor'}
          fillOpacity={isDetailed ? 0.45 : 0.2}
        />
        <path
          d={line}
          stroke="currentColor"
          strokeWidth={isDetailed ? 1.4 : 2}
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
};

/**
 * Pre-rendered frames of Wisp and of the butterfly: transparent animated WebP, so they sit on light
 * and dark pages alike, with no scripts or WebGL. A visitor who asks for reduced motion gets a
 * still picture of the same drawing.
 */
const frames = {
  wisp: { moving: wisp, still: wispStill },
  butterfly: { moving: butterfly, still: butterflyStill },
} as const;

type FramesProps = IconProps & {
  readonly kind: 'wisp' | 'butterfly';
};

const FramesLoadingIcon = ({ kind, className, width, height }: FramesProps) => {
  // Wisp is a round badge, so it is always a square; the butterfly may fill a wider spot.
  const box =
    kind === 'wisp'
      ? { width: Math.min(width, height), height: Math.min(width, height) }
      : { width, height };

  return (
    <span
      aria-hidden="true"
      data-brand-loader={kind}
      data-brand={getExperienceBrand()}
      className={classNames(styles[kind], className)}
      style={box}
    >
      <picture>
        <source media="(prefers-reduced-motion: reduce)" srcSet={frames[kind].still} />
        <img className={styles.frames} src={frames[kind].moving} alt="" draggable={false} />
      </picture>
    </span>
  );
};

const drawAnimation = (animation: LoaderAnimation, box: IconProps) => {
  switch (animation) {
    case 'seal': {
      return <SealLoadingIcon {...box} />;
    }
    case 'wisp':
    case 'butterfly': {
      return <FramesLoadingIcon kind={animation} {...box} />;
    }
    default: {
      return <UpstreamLoadingIcon {...box} />;
    }
  }
};

const LoadingIcon = ({ className, type = 'button', width, height }: Props) => {
  const { animation, size, image } = getLoaderSetting(type);
  const box = { className, width: width ?? size, height: height ?? size };
  const status = useLoaderImageStatus(image?.src);

  // An app's own picture: the animation fills its box until the picture has loaded, and takes the
  // box again if the picture fails.
  if (image && status !== 'failed') {
    return (
      <ImageLoadingIcon
        image={image}
        status={status}
        fallback={drawAnimation(animation, { width: box.width, height: box.height })}
        {...box}
      />
    );
  }

  return drawAnimation(animation, box);
};

export default LoadingIcon;
