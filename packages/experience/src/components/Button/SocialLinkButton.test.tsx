import { fireEvent, render } from '@testing-library/react';

import SocialLinkButton from './SocialLinkButton';

it('prevents duplicate social sign-in before the debounced loader appears', () => {
  const onClick = jest.fn();
  const props = { target: 'google', name: { en: 'Google' }, logo: '', onClick };
  const { getByRole, rerender } = render(<SocialLinkButton {...props} isLoading />);
  const button = getByRole('button');

  expect(button.hasAttribute('disabled')).toBe(true);
  expect(button.getAttribute('aria-busy')).toBe('true');
  fireEvent.click(button);
  expect(onClick).not.toHaveBeenCalled();

  rerender(<SocialLinkButton {...props} />);
  expect(button.hasAttribute('disabled')).toBe(false);
  expect(button.hasAttribute('aria-busy')).toBe(false);
  fireEvent.click(button);
  expect(onClick).toHaveBeenCalledTimes(1);
});
