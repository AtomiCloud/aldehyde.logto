import { useSyncExternalStore } from 'react';

/**
 * AtomiCloud fork patch: an app's own loader picture that failed to load (blocked, missing, not a
 * picture). It is remembered for the rest of this page, so a busy button that mounts again and again
 * does not ask for a broken file each time, and every place that draws the loader agrees to draw the
 * animation instead.
 */
const failed = new Set<string>();
const listeners = new Set<() => void>();

export const markLoaderImageFailed = (src: string) => {
  if (failed.has(src)) {
    return;
  }

  failed.add(src);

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

export const isLoaderImageFailed = (src?: string) => (src ? failed.has(src) : false);

export const useIsLoaderImageFailed = (src?: string) =>
  useSyncExternalStore(subscribe, () => isLoaderImageFailed(src));

/** For tests: forget every failure. */
export const resetLoaderImageFailures = () => {
  failed.clear();
};
