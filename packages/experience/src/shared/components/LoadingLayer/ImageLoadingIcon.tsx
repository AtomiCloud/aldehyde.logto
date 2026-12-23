import { type LoaderImage } from '@logto/schemas';
import classNames from 'classnames';

import { markLoaderImageFailed } from '@/shared/utils/loader-image';

import styles from './index.module.scss';

type Props = {
  readonly className?: string;
  readonly image: LoaderImage;
  readonly width: number;
  readonly height: number;
};

/**
 * AtomiCloud fork patch: an app's own loader picture (animated WebP, GIF, SVG or PNG). Core has
 * checked the URL; the page draws it through an `<img>` only, so an SVG cannot run scripts, and the
 * URL never goes into CSS. The box has its size from the first paint (nothing shifts while the picture
 * loads or fails), and a failed load is reported so the caller draws the animation instead.
 */
const ImageLoadingIcon = ({ className, image, width, height }: Props) => (
  <span
    aria-hidden="true"
    data-brand-loader="image"
    className={classNames(styles.image, className)}
    style={{ width, height }}
  >
    <picture>
      {image.still && <source media="(prefers-reduced-motion: reduce)" srcSet={image.still} />}
      <img
        className={styles.frames}
        src={image.src}
        alt=""
        draggable={false}
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => {
          markLoaderImageFailed(image.src);
        }}
      />
    </picture>
  </span>
);

export default ImageLoadingIcon;
