import { useEffect, useRef, useState } from 'react';

/** Show immediately and keep the words, disabled state and aria-busy together for at least 400ms. */
const useBusyShown = (busy: boolean) => {
  const [shown, setShown] = useState(busy);
  const shownAt = useRef(Date.now());

  useEffect(() => {
    if (busy) {
      // eslint-disable-next-line @silverhand/fp/no-mutation -- retain the start time across renders
      shownAt.current = Date.now();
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
  }, [busy]);

  return busy || shown;
};

export default useBusyShown;
