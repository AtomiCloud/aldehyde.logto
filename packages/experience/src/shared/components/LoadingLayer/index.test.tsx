import { render } from '@testing-library/react';

import RotatingRingIcon from '@/shared/components/Button/RotatingRingIcon';

import LoadingLayer, { LoadingIcon } from '.';

describe('Brand loaders', () => {
  it('uses a decorative seal and wave for inline loaders', () => {
    const { container } = render(<LoadingIcon className="custom-loader" />);
    const loader = container.querySelector('[data-brand-loader="inline"]');

    expect(loader?.classList.contains('custom-loader')).toBe(true);
    expect(loader?.getAttribute('aria-hidden')).toBe('true');
    expect(loader?.getAttribute('focusable')).toBe('false');
    expect(loader?.querySelector('image')).not.toBeNull();
    expect(loader?.querySelector('path[stroke="currentColor"]')).not.toBeNull();
  });

  it('uses the section loader and its back wave for loading layers', () => {
    const { container } = render(<LoadingLayer />);
    const loader = container.querySelector('[data-brand-loader="section"]');

    expect(loader).not.toBeNull();
    expect(loader?.querySelectorAll('path')).toHaveLength(3);
  });

  it('replaces the shared social, passkey and avatar ring entry point with the same seal', () => {
    const { container } = render(<RotatingRingIcon />);

    expect(container.querySelector('[data-brand-loader="inline"] image')).not.toBeNull();
  });
});
