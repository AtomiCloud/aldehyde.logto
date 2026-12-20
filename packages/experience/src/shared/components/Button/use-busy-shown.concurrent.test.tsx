import type * as ReactModule from 'react';
import type * as ReactDom from 'react-dom';
import type * as ReactDomClient from 'react-dom/client';

import type useBusyShownType from './use-busy-shown';

type MockScheduler = {
  unstable_yieldValue: (value: string) => void;
  unstable_clearYields: () => string[];
  unstable_flushNumberOfYields: (count: number) => void;
  unstable_flushAllWithoutAsserting: () => void;
  unstable_getFirstCallbackNode: () => unknown;
};

it.each([
  { scenario: 'after a yielded render commits', hasQueuedRelease: false },
  { scenario: 'after an older release update was queued', hasQueuedRelease: true },
])('holds busy for 400ms $scenario', ({ hasQueuedRelease }) => {
  jest.useFakeTimers({ now: 10_000 });
  /* eslint-disable unicorn/prefer-module -- Jest's isolated renderer must resolve React DOM's own transitive scheduler. */
  const schedulerPath = require.resolve('scheduler', { paths: [require.resolve('react-dom')] });
  const mockPath = require.resolve('scheduler/unstable_mock', {
    paths: [require.resolve('react-dom')],
  });
  /* eslint-enable unicorn/prefer-module */

  // Drive the scheduler directly: act would drain the render we intentionally pause.
  const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previousActEnvironment = environment.IS_REACT_ACT_ENVIRONMENT;
  // eslint-disable-next-line @silverhand/fp/no-mutation -- drive concurrent work without act flushing it
  environment.IS_REACT_ACT_ENVIRONMENT = false;

  try {
    jest.isolateModules(() => {
      jest.doMock(schedulerPath, () => jest.requireActual(mockPath));
      const scheduler = jest.requireActual<MockScheduler>(mockPath);
      const React = jest.requireActual<typeof ReactModule>('react');
      const { flushSync } = jest.requireActual<typeof ReactDom>('react-dom');
      const { createRoot } = jest.requireActual<typeof ReactDomClient>('react-dom/client');
      const { default: useBusyShown } = jest.requireActual<{ default: typeof useBusyShownType }>(
        './use-busy-shown'
      );

      const Yield = () => {
        scheduler.unstable_yieldValue('busy render');
        return null;
      };
      const Probe = ({ isBusy }: { readonly isBusy: boolean }) => {
        const shown = useBusyShown(isBusy);
        return React.createElement(
          'button',
          { disabled: shown },
          React.createElement(Yield),
          React.createElement('span', null, 'busy words')
        );
      };
      const container = document.createElement('div');
      const root = createRoot(container);
      const render = (isBusy: boolean) => {
        root.render(
          React.createElement(React.StrictMode, null, React.createElement(Probe, { isBusy }))
        );
      };

      try {
        render(false);
        scheduler.unstable_flushAllWithoutAsserting();
        scheduler.unstable_clearYields();
        expect(container.querySelector('button')?.disabled).toBe(false);

        if (hasQueuedRelease) {
          flushSync(() => {
            render(true);
          });
          jest.setSystemTime(10_005);
          flushSync(() => {
            render(false);
          });

          // Enqueue the first hold's release without flushing its React update.
          jest.advanceTimersByTime(395);
          expect(scheduler.unstable_getFirstCallbackNode()).not.toBeNull();
          expect(container.querySelector('button')?.disabled).toBe(true);

          flushSync(() => {
            render(true);
          });
          jest.advanceTimersByTime(5);
          flushSync(() => {
            render(false);
          });
        } else {
          React.startTransition(() => {
            render(true);
          });
          scheduler.unstable_flushNumberOfYields(1);
          expect(scheduler.unstable_clearYields()).toContain('busy render');
          expect(container.querySelector('button')?.disabled).toBe(false);

          // Rendering took 600ms, but the busy UI has not been committed until now.
          jest.setSystemTime(10_600);
          scheduler.unstable_flushAllWithoutAsserting();
          expect(container.querySelector('button')?.disabled).toBe(true);

          jest.setSystemTime(10_605);
          render(false);
        }

        // Drain older React work after the new busy state has already committed.
        scheduler.unstable_flushAllWithoutAsserting();
        jest.advanceTimersByTime(0);
        scheduler.unstable_flushAllWithoutAsserting();
        expect(container.querySelector('button')?.disabled).toBe(true);

        jest.advanceTimersByTime(394);
        scheduler.unstable_flushAllWithoutAsserting();
        expect(container.querySelector('button')?.disabled).toBe(true);
        jest.advanceTimersByTime(1);
        scheduler.unstable_flushAllWithoutAsserting();
        expect(container.querySelector('button')?.disabled).toBe(false);
      } finally {
        root.unmount();
        jest.dontMock(schedulerPath);
      }
    });
  } finally {
    // eslint-disable-next-line @silverhand/fp/no-mutation -- restore the prior test environment
    environment.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    jest.useRealTimers();
  }
});
