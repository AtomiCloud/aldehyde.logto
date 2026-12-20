import { useLayoutEffect, useRef, useState } from 'react';

/** Show immediately and keep the words, disabled state and aria-busy together for at least 400ms. */
const useBusyShown = (busy: boolean) => {
  const [shown, setShown] = useState(busy);
  const shownAt = useRef<number>();

  // Latch before commit so a fast response cannot briefly re-enable the control.
  // The layout effect starts the clock once this render is committed.
  if (busy && !shown) {
    setShown(true);
  }

  useLayoutEffect(() => {
    if (!shown) {
      // eslint-disable-next-line @silverhand/fp/no-mutation -- reset between committed busy periods
      shownAt.current = undefined;
      return;
    }

    if (busy || shownAt.current === undefined) {
      // eslint-disable-next-line @silverhand/fp/no-mutation -- begin the hold only after DOM commit
      shownAt.current = Date.now();
    }

    if (busy) {
      // Supersede any release update that an older timer already queued.
      setShown(true);
      return;
    }

    const timer = setTimeout(
      () => {
        setShown(false);
      },
      Math.max(0, 400 - (Date.now() - shownAt.current))
    );

    return () => {
      clearTimeout(timer);
    };
  }, [busy, shown]);

  return busy || shown;
};

export default useBusyShown;
