import { type LoaderImage } from '@logto/schemas';
import classNames from 'classnames';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import {
  markLoaderImageFailed,
  selectedLoaderImageUrl,
  useLoaderImageFailed,
} from '@/shared/utils/loader-image';

import styles from './index.module.scss';

type Props = {
  readonly className?: string;
  readonly image: LoaderImage;
  readonly width: number;
  readonly height: number;
  /** The animation underneath: drawn in the same box until this picture is ready, or if it fails. */
  readonly fallback: ReactNode;
};

type Status = 'pending' | 'loaded' | 'failed';

/**
 * AtomiCloud fork patch: an app's own loader picture (animated WebP, GIF, SVG or PNG). Core has
 * checked the URL; the page draws it through an `<img>` only, so an SVG cannot run scripts, and the
 * URL never goes into CSS. The box has its size from the first paint, so nothing shifts. Every
 * element has its own status: while its picture is loading, the animation underneath is drawn in the
 * box at once and the picture waits invisible on top of it; when it has loaded the picture takes its
 * place; if it fails (or its address is known to be broken) only the animation stays. The parent keys
 * this component by the addresses, so new addresses start again at `pending`.
 */
const ImageLoadingIcon = ({ className, image, width, height, fallback }: Props) => {
  const [loadState, setLoadState] = useState<Status>('pending');
  const isKnownBroken = useLoaderImageFailed(image);
  const status: Status = isKnownBroken ? 'failed' : loadState;
  const picture = useRef<HTMLImageElement>(null);

  // A picture that finished loading before React attached its handler (cache, early paint).
  useEffect(() => {
    if (picture.current?.complete && picture.current.naturalWidth > 0) {
      setLoadState((current) => (current === 'pending' ? 'loaded' : current));
    }
  }, []);

  return (
    <span
      aria-hidden="true"
      data-brand-loader="image"
      data-image-status={status}
      className={classNames(styles.image, className)}
      style={{ width, height }}
    >
      {status !== 'loaded' && <span className={styles.imageFallback}>{fallback}</span>}
      {status !== 'failed' && (
        <picture>
          {image.still && <source media="(prefers-reduced-motion: reduce)" srcSet={image.still} />}
          <img
            ref={picture}
            className={classNames(styles.frames, status !== 'loaded' && styles.imageWaiting)}
            src={image.src}
            alt=""
            draggable={false}
            decoding="async"
            referrerPolicy="no-referrer"
            onLoad={() => {
              setLoadState('loaded');
            }}
            onError={(event) => {
              setLoadState('failed');
              markLoaderImageFailed(
                event.currentTarget.currentSrc || selectedLoaderImageUrl(image)
              );
            }}
          />
        </picture>
      )}
    </span>
  );
};

export default ImageLoadingIcon;
