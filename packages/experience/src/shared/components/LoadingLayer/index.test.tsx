import { render } from '@testing-library/react';

import { setupI18nForTesting } from '@/jest.setup';
import RotatingRingIcon from '@/shared/components/Button/RotatingRingIcon';

import LoadingLayer, { LoadingIcon, LoadingStatus } from '.';

const setBrand = (brand?: 'snatcherseal') => {
  // eslint-disable-next-line @silverhand/fp/no-mutation -- tests stage the SSR global
  window.logtoSsr = { brand } as unknown as typeof logtoSsr;
};

beforeAll(async () => {
  await setupI18nForTesting({
    translation: { account_center: { sessions: { loading: 'Loading...' } } },
  });
});

describe('Upstream loaders without a brand', () => {
  beforeEach(() => {
    setBrand();
  });

  it('draws the upstream spinner in the layer and the ring entry point', () => {
    const { container, getByRole } = render(
      <>
        <LoadingLayer />
        <RotatingRingIcon />
      </>
    );

    expect(container.querySelector('[data-brand-loader]')).toBeNull();
    expect(container.querySelector('image')).toBeNull();
    expect(container.querySelector('.upstreamLoadingIcon')).not.toBeNull();
    expect(getByRole('status').classList.contains('container')).toBe(true);
    expect(getByRole('status').textContent).toContain('Loading...');
  });
});

describe('SnatcherSeal loaders', () => {
  beforeEach(() => {
    setBrand('snatcherseal');
  });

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
    const { container, getByRole } = render(<LoadingLayer />);
    const loader = container.querySelector('[data-brand-loader="section"]');

    expect(loader).not.toBeNull();
    expect(loader?.querySelectorAll('path')).toHaveLength(3);
    expect(getByRole('status').textContent).toBe('Loading...');
  });

  it('announces inline social-landing loading while keeping the illustration decorative', () => {
    const { getByRole } = render(<LoadingStatus />);
    const status = getByRole('status');

    expect(status.textContent).toBe('Loading...');
    expect(status.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('replaces the shared social, passkey and avatar ring entry point with the same seal', () => {
    const { container } = render(<RotatingRingIcon />);

    expect(container.querySelector('[data-brand-loader="inline"] image')).not.toBeNull();
  });
});
