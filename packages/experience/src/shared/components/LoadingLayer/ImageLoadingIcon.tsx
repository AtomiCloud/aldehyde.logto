import { type LoaderImage } from '@logto/schemas';
import classNames from 'classnames';
import { type ReactNode } from 'react';

import {
  type LoaderImageStatus,
  markLoaderImageFailed,
  markLoaderImageLoaded,
} from '@/shared/utils/loader-image';

import styles from './index.module.scss';

type Props = {
  readonly className?: string;
  readonly image: LoaderImage;
  readonly width: number;
  readonly height: number;
  readonly status: LoaderImageStatus;
  /** The animation underneath: drawn in the same box until the picture is ready. */
  readonly fallback: ReactNode;
};

/**
 * AtomiCloud fork patch: an app's own loader picture (animated WebP, GIF, SVG or PNG). Core has
 * checked the URL; the page draws it through an `<img>` only, so an SVG cannot run scripts, and the
 * URL never goes into CSS. The box has its size from the first paint, so nothing shifts. While the
 * picture is still loading, the animation underneath is drawn in the box at once and the picture waits
 * invisible on top of it; when it has loaded the picture takes its place. A failed load is reported
 * so the caller draws the animation alone from then on (same box again).
 */
const ImageLoadingIcon = ({ className, image, width, height, status, fallback }: Props) => (
  <span
    aria-hidden="true"
    data-brand-loader="image"
    data-image-status={status}
    className={classNames(styles.image, className)}
    style={{ width, height }}
  >
    {status !== 'loaded' && <span className={styles.imageFallback}>{fallback}</span>}
    <picture>
      {image.still && <source media="(prefers-reduced-motion: reduce)" srcSet={image.still} />}
      <img
        className={classNames(styles.frames, status !== 'loaded' && styles.imageWaiting)}
        src={image.src}
        alt=""
        draggable={false}
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={() => {
          markLoaderImageLoaded(image.src);
        }}
        onError={() => {
          markLoaderImageFailed(image.src);
        }}
      />
    </picture>
  </span>
);

export default ImageLoadingIcon;
