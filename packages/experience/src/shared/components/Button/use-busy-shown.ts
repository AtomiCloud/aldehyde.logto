import { useEffect, useState } from 'react';

/** Show immediately and keep the words, disabled state and aria-busy together for at least 400ms. */
const useBusyShown = (busy: boolean) => {
  const [gate, setGate] = useState(() => ({ busy, until: busy ? Date.now() + 400 : 0 }));

  // Capture the transition before commit: a passive effect can lag behind a fast response
  // and briefly re-enable the control before committing its minimum busy hold.
  if (busy !== gate.busy) {
    setGate({ busy, until: busy ? Date.now() + 400 : gate.until });
  }

  useEffect(() => {
    if (busy || gate.until === 0) {
      return;
    }

    const timer = setTimeout(
      () => {
        setGate((current) =>
          current.busy || current.until !== gate.until ? current : { ...current, until: 0 }
        );
      },
      Math.max(0, gate.until - Date.now())
    );

    return () => {
      clearTimeout(timer);
    };
  }, [busy, gate.until]);

  return busy || gate.until !== 0;
};

export default useBusyShown;
