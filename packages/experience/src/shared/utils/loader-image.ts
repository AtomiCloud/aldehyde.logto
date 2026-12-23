import { type LoaderImage } from '@logto/schemas';
import { useSyncExternalStore } from 'react';

/**
 * AtomiCloud fork patch: the addresses of an app's own loader pictures that failed to load on this
 * page (blocked, missing, not a picture). They are remembered, so a busy button that mounts again and
 * again does not ask for a broken file each time, and every loader that would show that very file
 * draws its animation instead. What loaded, and what is still loading, is each picture's own business
 * (see `ImageLoadingIcon`): a second `<img>` with the same address still draws the animation until
 * it has its own picture. A failure is remembered for the address that really failed (the still under
 * reduced motion, else the picture), so a working address is never blamed for another one.
 */
const failed = new Set<string>();
const listeners = new Set<() => void>();

const normalise = (url: string): string => {
  try {
    return new URL(url).href;
  } catch {
    return url;
  }
};

const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The address the browser picks for this picture right now: the still under reduced motion. */
export const selectedLoaderImageUrl = ({ src, still }: LoaderImage): string =>
  normalise(still !== undefined && prefersReducedMotion() ? still : src);

export const markLoaderImageFailed = (url: string) => {
  const key = normalise(url);

  if (failed.has(key)) {
    return;
  }

  failed.add(key);

  for (const listener of listeners) {
    listener();
  }
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
};

/** Whether the address this picture would use right now is known to be broken. */
export const useLoaderImageFailed = (image: LoaderImage): boolean =>
  useSyncExternalStore(subscribe, () => failed.has(selectedLoaderImageUrl(image)));

/** For tests: forget everything. */
export const resetLoaderImageFailures = () => {
  failed.clear();
};
