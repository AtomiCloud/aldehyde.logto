import { fireEvent, render } from '@testing-library/react';

import { setupI18nForTesting } from '@/jest.setup';

import Button from '.';

beforeAll(async () => {
  await setupI18nForTesting({
    translation: {
      action: { sign_in: 'Sign in' },
      account_center: { sessions: { loading: 'Loading...' } },
    },
  });
});

describe('Shimmer button', () => {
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
    fireEvent.click(getByRole('button'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
