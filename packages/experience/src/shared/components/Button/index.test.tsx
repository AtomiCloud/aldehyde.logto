import { type ExperienceBrand } from '@logto/schemas';
import { act, fireEvent, render } from '@testing-library/react';
import { useLayoutEffect, useRef, useState } from 'react';

import { setupI18nForTesting } from '@/jest.setup';

import Button from '.';

jest.useFakeTimers();

const setBrand = (brand?: ExperienceBrand) => {
  // eslint-disable-next-line @silverhand/fp/no-mutation -- tests stage the SSR global
  window.logtoSsr = { brand } as unknown as typeof logtoSsr;
};

afterEach(() => {
  jest.clearAllTimers();
});

beforeAll(async () => {
  await setupI18nForTesting({
    translation: {
      action: { sign_in: 'Sign in' },
      account_center: { sessions: { loading: 'Loading...' } },
    },
  });
});

describe('Upstream button without a brand', () => {
  beforeEach(() => {
    setBrand();
  });

  it('tells its styles no brand', () => {
    const { getByRole } = render(<Button title="action.sign_in" />);

    expect(Object.hasOwn(getByRole('button').dataset, 'brand')).toBe(false);
  });

  it('keeps its title and shows the ring, with the same guard against a second submit', () => {
    const onClick = jest.fn();
    const { container, getByRole, queryByText, rerender } = render(
      <Button title="action.sign_in" onClick={onClick} />
    );
    rerender(<Button isLoading title="action.sign_in" onClick={onClick} />);
    act(() => {
      jest.advanceTimersByTime(300);
    });

    const button = getByRole('button', { name: /Sign in/ });
    expect(queryByText('Loading...')).toBeNull();
    expect(container.querySelector('.shine')).toBeNull();
    expect(container.querySelector('.iconVisible svg')).not.toBeNull();
    expect(button.classList.contains('loadingActive')).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe.each(['snatcherseal', 'lazytax'] as const)('Shimmer button for %s', (brand) => {
  beforeEach(() => {
    setBrand(brand);
  });

  it('draws the shimmer and the busy words, and tells its brand to the styles', () => {
    const { container, getByRole } = render(<Button isLoading title="action.sign_in" />);

    expect(container.querySelector('.shine')).not.toBeNull();
    expect(container.querySelector('.iconVisible')).toBeNull();
    expect(getByRole('button', { name: 'Loading...' }).dataset.brand).toBe(brand);
  });

  it('never enables between a fast response and the minimum busy hold', () => {
    const onCommit = jest.fn();
    const FastResponse = () => {
      const [loading, setLoading] = useState(false);
      const container = useRef<HTMLDivElement>(null);

      // Finish before the passive busy effect can commit, as fast validation does.
      useLayoutEffect(() => {
        onCommit(container.current?.querySelector('button')?.disabled);
        if (loading) {
          setLoading(false);
        }
      }, [loading]);

      return (
        <div ref={container}>
          <Button
            title="action.sign_in"
            isLoading={loading}
            onClick={() => {
              setLoading(true);
            }}
          />
        </div>
      );
    };
    const { getByRole } = render(<FastResponse />);
    onCommit.mockClear();

    fireEvent.click(getByRole('button'));

    expect(onCommit).not.toHaveBeenCalledWith(false);
    expect(getByRole('button').hasAttribute('disabled')).toBe(true);
    act(() => {
      jest.advanceTimersByTime(400);
    });
    expect(getByRole('button').hasAttribute('disabled')).toBe(false);
  });

  it('reserves both labels and immediately exposes only the busy label while loading', () => {
    const { getByRole, getByText, rerender } = render(<Button title="action.sign_in" />);
    const idle = getByText('Sign in');
    const busy = getByText('Loading...');

    expect(getByRole('button', { name: 'Sign in' }).hasAttribute('aria-busy')).toBe(false);
    expect(busy.getAttribute('aria-hidden')).toBe('true');

    rerender(<Button isLoading title="action.sign_in" />);

    const button = getByRole('button', { name: 'Loading...' });
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.hasAttribute('disabled')).toBe(true);
    expect(idle.getAttribute('aria-hidden')).toBe('true');
    // Neither label is removed, so the grid keeps reserving the same space.
    expect(getByText('Sign in')).toBe(idle);
    expect(getByText('Loading...')).toBe(busy);

    rerender(<Button title="action.sign_in" />);

    // A quick response keeps the words and duplicate-submit guard together for the full 400ms.
    act(() => {
      jest.advanceTimersByTime(399);
    });
    expect(getByRole('button', { name: 'Loading...' }).hasAttribute('disabled')).toBe(true);
    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(getByRole('button', { name: 'Sign in' }).hasAttribute('disabled')).toBe(false);
    expect(busy.getAttribute('aria-hidden')).toBe('true');
  });

  it('prevents a second submission while busy and preserves an explicit disabled state', () => {
    const onClick = jest.fn();
    const { getByRole, rerender } = render(
      <Button isLoading title="action.sign_in" htmlType="submit" onClick={onClick} />
    );

    fireEvent.click(getByRole('button'));
    expect(onClick).not.toHaveBeenCalled();

    rerender(<Button isDisabled title="action.sign_in" onClick={onClick} />);
    fireEvent.click(getByRole('button'));
    expect(onClick).not.toHaveBeenCalled();

    rerender(<Button title="action.sign_in" onClick={onClick} />);
    act(() => {
      jest.advanceTimersByTime(400);
    });
    fireEvent.click(getByRole('button'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('cancels a pending hide when another request starts and holds the new busy state', () => {
    const { getByRole, rerender } = render(<Button isLoading title="action.sign_in" />);
    act(() => {
      jest.advanceTimersByTime(200);
    });
    rerender(<Button title="action.sign_in" />);
    act(() => {
      jest.advanceTimersByTime(100);
    });
    rerender(<Button isLoading title="action.sign_in" />);
    act(() => {
      jest.advanceTimersByTime(100);
    });
    rerender(<Button title="action.sign_in" />);
    act(() => {
      jest.advanceTimersByTime(299);
    });
    expect(getByRole('button', { name: 'Loading...' }).getAttribute('aria-busy')).toBe('true');
    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(getByRole('button', { name: 'Sign in' }).hasAttribute('disabled')).toBe(false);
  });

  it('releases a long request as soon as it completes', () => {
    const { getByRole, rerender } = render(<Button isLoading title="action.sign_in" />);
    act(() => {
      jest.advanceTimersByTime(600);
    });
    rerender(<Button title="action.sign_in" />);
    act(() => {
      jest.advanceTimersByTime(0);
    });
    expect(getByRole('button', { name: 'Sign in' }).hasAttribute('aria-busy')).toBe(false);
  });

  it('keeps the busy guard authoritative over native disabled and aria-busy props', () => {
    const onClick = jest.fn();
    const { getByRole, rerender } = render(
      <Button
        isLoading
        disabled={false}
        aria-busy={false}
        title="action.sign_in"
        onClick={onClick}
      />
    );
    const button = getByRole('button');
    expect(button.hasAttribute('disabled')).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();

    rerender(
      <Button disabled={false} aria-busy={false} title="action.sign_in" onClick={onClick} />
    );
    expect(button.hasAttribute('disabled')).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    act(() => {
      jest.advanceTimersByTime(400);
    });
    expect(button.hasAttribute('disabled')).toBe(false);

    rerender(<Button disabled title="action.sign_in" onClick={onClick} />);
    expect(button.hasAttribute('disabled')).toBe(true);
  });
});
