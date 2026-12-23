import { useSyncExternalStore } from 'react';

/**
 * AtomiCloud fork patch: what became of an app's own loader picture on this page. A picture that
 * failed to load (blocked, missing, not a picture) is remembered, so a busy button that mounts again
 * and again does not ask for a broken file each time; one that loaded is remembered too, so the next
 * loader shows it at once. Until one of the two happens the status is `pending`, and every place that
 * draws the loader draws the animation underneath meanwhile. All of them agree, because they share
 * this store.
 */
export type LoaderImageStatus = 'pending' | 'loaded' | 'failed';

const known = new Map<string, Exclude<LoaderImageStatus, 'pending'>>();
const listeners = new Set<() => void>();

const settle = (src: string, status: Exclude<LoaderImageStatus, 'pending'>) => {
  // A failure is final for this page, even if the same address loaded before.
  if (known.get(src) === status || known.get(src) === 'failed') {
    return;
  }

  known.set(src, status);

  for (const listener of listeners) {
    listener();
  }
};

export const markLoaderImageFailed = (src: string) => {
  settle(src, 'failed');
};

export const markLoaderImageLoaded = (src: string) => {
  settle(src, 'loaded');
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
};

export const getLoaderImageStatus = (src?: string): LoaderImageStatus =>
  (src ? known.get(src) : undefined) ?? 'pending';

export const useLoaderImageStatus = (src?: string): LoaderImageStatus =>
  useSyncExternalStore(subscribe, () => getLoaderImageStatus(src));

/** For tests: forget everything. */
export const resetLoaderImageFailures = () => {
  known.clear();
};
