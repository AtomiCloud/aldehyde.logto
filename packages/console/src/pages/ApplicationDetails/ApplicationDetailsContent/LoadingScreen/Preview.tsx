/* AtomiCloud fork: English text is inline on purpose (no new phrases in packages/phrases). */
import { type LoaderAnimation, type LoaderType } from '@logto/schemas';
import classNames from 'classnames';
import { useState } from 'react';

import butterflyStill from './assets/butterfly-loader-still.webp';
import butterfly from './assets/butterfly-loader.webp';
import LoadingSvg from './assets/loading-icon.svg?react';
import seal48 from './assets/seal-loader-48.webp';
import seal96 from './assets/seal-loader-96.webp';
import wispStill from './assets/wisp-loader-still.webp';
import wisp from './assets/wisp-loader.webp';
import styles from './index.module.scss';
import { type LoadingScreenForm, resolvePreview } from './utils';

type Props = {
  readonly type: LoaderType;
  readonly form: LoadingScreenForm;
};

type DrawingProps = { readonly animation: LoaderAnimation; readonly size: number };

const reducedMotion = '(prefers-reduced-motion: reduce)';

// Wisp and the butterfly are animated pictures: a visitor who asks for reduced motion gets a still one.
function Frames({
  moving,
  still,
  size,
  className,
}: {
  readonly moving: string;
  readonly still: string;
  readonly size: number;
  readonly className?: string;
}) {
  return (
    <picture>
      <source media={reducedMotion} srcSet={still} />
      <img className={className} src={moving} width={size} height={size} alt="" />
    </picture>
  );
}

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
      return <Frames moving={wisp} still={wispStill} size={size} className={styles.wisp} />;
    }
    case 'butterfly': {
      return <Frames moving={butterfly} still={butterflyStill} size={size} />;
    }
    default: {
      return <LoadingSvg width={size} height={size} className={styles.spinner} />;
    }
  }
}

const drawnWhenUnknown = 32;

type Status = 'pending' | 'loaded' | 'failed';

function FailedNote({ hasAnimation }: { readonly hasAnimation: boolean }) {
  return (
    <div className={styles.note}>
      Could not load,{' '}
      {hasAnimation
        ? 'visitors see the animation.'
        : 'visitors see the animation the deployment sets.'}
    </div>
  );
}

function SizeNote({
  size,
  isUnknown,
  hasPicture,
  hasAnimation,
}: {
  readonly size?: number;
  readonly isUnknown: boolean;
  readonly hasPicture: boolean;
  readonly hasAnimation: boolean;
}) {
  return (
    <div className={styles.note}>
      {size === undefined
        ? `Size set by the deployment${isUnknown ? '' : `, drawn at ${drawnWhenUnknown}px here`}`
        : `${size}px`}
      {hasPicture ? ', own picture' : ''}
      {!hasAnimation && hasPicture ? ', animation set by the deployment' : ''}
    </div>
  );
}

/**
 * What visitors will get for one loader type. Where the look is not set here and no brand is chosen,
 * the deployment decides (its default, or an entry it has for this app) and this page cannot know it:
 * the preview then says "set by the deployment" instead of showing upstream's look.
 */
function Preview({ type, form }: Props) {
  const { animation, size, src, still } = resolvePreview(type, form);
  // What was loaded is tied to both addresses: fixing the still address alone loads the picture anew.
  const pictureKey = src === undefined ? undefined : `${src} ${still ?? ''}`;
  const [result, setResult] = useState<{ key: string; status: Status }>();
  const status: Status =
    pictureKey !== undefined && result?.key === pictureKey ? result.status : 'pending';
  const drawnSize = size ?? drawnWhenUnknown;
  // Nothing to draw: no animation known, and no picture (or one that cannot load)
  const isUnknown = animation === undefined && (src === undefined || status === 'failed');

  const drawing = (
    <>
      {src !== undefined && pictureKey !== undefined && status !== 'failed' && (
        <picture key={pictureKey}>
          {still && <source media={reducedMotion} srcSet={still} />}
          <img
            className={classNames(status !== 'loaded' && styles.waiting)}
            src={src}
            width={drawnSize}
            height={drawnSize}
            alt=""
            referrerPolicy="no-referrer"
            onLoad={() => {
              setResult({ key: pictureKey, status: 'loaded' });
            }}
            onError={() => {
              setResult({ key: pictureKey, status: 'failed' });
            }}
          />
        </picture>
      )}
      {(src === undefined || status !== 'loaded') && animation !== undefined && (
        <div className={src === undefined ? undefined : styles.underneath}>
          <Drawing animation={animation} size={drawnSize} />
        </div>
      )}
    </>
  );

  return (
    <div className={styles.preview}>
      <div className={styles.swatches}>
        {(['light', 'dark'] as const).map((theme) => (
          <div key={theme} className={classNames(styles.swatch, styles[theme])}>
            {isUnknown ? <div className={styles.unknown}>Set by the deployment</div> : drawing}
          </div>
        ))}
      </div>
      {status === 'failed' && <FailedNote hasAnimation={animation !== undefined} />}
      <SizeNote
        size={size}
        isUnknown={isUnknown}
        hasPicture={src !== undefined}
        hasAnimation={animation !== undefined}
      />
    </div>
  );
}

export default Preview;
