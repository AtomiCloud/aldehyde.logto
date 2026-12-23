/* AtomiCloud fork: English text is inline on purpose (no new phrases in packages/phrases). */
import {
  checkLoaderImageUrl,
  loaderPresets,
  loaderSizeRange,
  type LoaderAnimation,
  type LoaderType,
} from '@logto/schemas';
import classNames from 'classnames';
import { useState } from 'react';

import butterfly from './assets/butterfly-loader.webp';
import LoadingSvg from './assets/loading-icon.svg?react';
import seal48 from './assets/seal-loader-48.webp';
import seal96 from './assets/seal-loader-96.webp';
import wisp from './assets/wisp-loader.webp';
import styles from './index.module.scss';
import { type LoaderForm, type LoadingScreenForm } from './utils';

type Props = {
  readonly type: LoaderType;
  readonly form: LoadingScreenForm;
};

type DrawingProps = { readonly animation: LoaderAnimation; readonly size: number };

function Drawing({ animation, size }: DrawingProps) {
  switch (animation) {
    case 'seal': {
      return (
        <svg aria-hidden viewBox="0 0 24 24" width={size} height={size} className={styles.seal}>
          <image href={size >= 40 ? seal96 : seal48} x="1" y="0" width="22" height="21" />
          <path
            d="M0 21 Q3 19.4 6 21 T12 21 T18 21 T24 21"
            stroke="currentColor"
            strokeWidth="1.6"
            fill="none"
          />
        </svg>
      );
    }
    case 'wisp': {
      return <img className={styles.wisp} src={wisp} width={size} height={size} alt="" />;
    }
    case 'butterfly': {
      return <img src={butterfly} width={size} height={size} alt="" />;
    }
    default: {
      return <LoadingSvg width={size} height={size} className={styles.spinner} />;
    }
  }
}

const resolve = (type: LoaderType, form: LoadingScreenForm) => {
  const preset = loaderPresets[form.brand === 'default' ? 'upstream' : form.brand][type];
  const loader: LoaderForm = form.loaders[type];
  const sizeNumber = /^\d+$/.test(loader.size.trim()) ? Number(loader.size) : Number.NaN;
  const size =
    sizeNumber >= loaderSizeRange.min && sizeNumber <= loaderSizeRange.max
      ? sizeNumber
      : preset.size;
  const animation =
    (loader.animation === 'image' ? loader.fallback : loader.animation) || preset.animation;
  const src = loader.animation === 'image' ? checkLoaderImageUrl(loader.src).url : undefined;

  return { size, animation, src };
};

function Preview(props: Props) {
  const { size, animation, src } = resolve(props.type, props.form);
  const [failedSrc, setFailedSrc] = useState<string>();
  const isFailed = src !== undefined && failedSrc === src;

  return (
    <div className={styles.preview}>
      <div className={styles.swatches}>
        {(['light', 'dark'] as const).map((theme) => (
          <div key={theme} className={classNames(styles.swatch, styles[theme])}>
            {src !== undefined && !isFailed ? (
              <img
                src={src}
                width={size}
                height={size}
                alt=""
                onError={() => {
                  setFailedSrc(src);
                }}
              />
            ) : (
              <Drawing animation={animation} size={size} />
            )}
          </div>
        ))}
      </div>
      {isFailed && <div className={styles.note}>Could not load, visitors see the animation.</div>}
      <div className={styles.note}>
        {size}px{src === undefined ? '' : ', own picture'}
      </div>
    </div>
  );
}

export default Preview;
