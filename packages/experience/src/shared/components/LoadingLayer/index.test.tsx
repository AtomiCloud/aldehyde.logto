import {
  type ExperienceBrand,
  type ExperienceLoaders,
  loaderPresets,
  loaderSizeRange,
} from '@logto/schemas';
import { render } from '@testing-library/react';

import { setupI18nForTesting } from '@/jest.setup';
import RotatingRingIcon from '@/shared/components/Button/RotatingRingIcon';

import LoadingLayer, { LoadingIcon, LoadingStatus } from '.';

// The image stub returns an empty string, so give each picture its own name to tell them apart.
jest.mock('@/assets/images/wisp-loader.webp', () => 'wisp-moving.webp');
jest.mock('@/assets/images/wisp-loader-still.webp', () => 'wisp-still.webp');
jest.mock('@/assets/images/butterfly-loader.webp', () => 'butterfly-moving.webp');
jest.mock('@/assets/images/butterfly-loader-still.webp', () => 'butterfly-still.webp');

const setSsr = (brand?: ExperienceBrand, loaders?: ExperienceLoaders) => {
  // eslint-disable-next-line @silverhand/fp/no-mutation -- tests stage the SSR global
  window.logtoSsr = { brand, loaders } as unknown as typeof logtoSsr;
};

const find = (container: HTMLElement, selector: string) =>
  container.querySelector(selector) ?? undefined;

// An svg carries its size in attributes, the picture loaders in style.
const sized = (loader: Element | undefined) => ({
  width: loader?.getAttribute('width') ?? (loader instanceof HTMLElement ? loader.style.width : ''),
  height:
    loader?.getAttribute('height') ?? (loader instanceof HTMLElement ? loader.style.height : ''),
});

beforeAll(async () => {
  await setupI18nForTesting({
    translation: { account_center: { sessions: { loading: 'Loading...' } } },
  });
});

describe('Upstream loaders without a brand', () => {
  beforeEach(() => {
    setSsr();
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

  it('keeps upstream sizes: 32px spinner in a 60px tile, 21x20 ring', () => {
    const { container, getByRole } = render(
      <>
        <LoadingLayer />
        <LoadingStatus />
        <RotatingRingIcon />
      </>
    );

    expect(container.querySelector('[role="status"]')?.getAttribute('style')).toContain(
      '--loader-size: 32px'
    );
    expect(sized(find(container, '.upstreamLoadingIcon'))).toEqual({
      width: '32',
      height: '32',
    });
    const ring = find(container, '.icon');
    expect(sized(ring)).toEqual({ width: '21', height: '20' });
  });
});

describe('SnatcherSeal loaders', () => {
  beforeEach(() => {
    setSsr('snatcherseal', loaderPresets.snatcherseal);
  });

  it('uses a decorative seal and wave for inline loaders', () => {
    const { container } = render(<LoadingIcon className="custom-loader" />);
    const loader = find(container, '[data-brand-loader="inline"]');

    expect(loader?.classList.contains('custom-loader')).toBe(true);
    expect(loader?.getAttribute('aria-hidden')).toBe('true');
    expect(loader?.getAttribute('focusable')).toBe('false');
    expect(loader?.querySelector('image')).not.toBeNull();
    expect(loader?.querySelector('path[stroke="currentColor"]')).not.toBeNull();
    expect(sized(loader)).toEqual({ width: '24', height: '24' });
  });

  it('uses the section loader and its back wave for loading layers', () => {
    const { container, getByRole } = render(<LoadingLayer />);
    const loader = find(container, '[data-brand-loader="section"]');

    expect(loader).not.toBeNull();
    expect(loader?.querySelectorAll('path')).toHaveLength(3);
    expect(sized(loader)).toEqual({ width: '48', height: '48' });
    expect(getByRole('status').textContent).toBe('Loading...');
    expect(getByRole('status').classList.contains('brandContainer')).toBe(true);
    expect(getByRole('status').getAttribute('style')).toContain('--loader-size: 48px');
  });

  it('draws a section outside the layer as the 48px detailed seal', () => {
    const { container } = render(<LoadingStatus size="section" />);

    expect(sized(find(container, '[data-brand-loader="section"]'))).toEqual({
      width: '48',
      height: '48',
    });
  });

  it('announces inline social-landing loading while keeping the illustration decorative', () => {
    const { getByRole } = render(<LoadingStatus />);
    const status = getByRole('status');

    expect(status.textContent).toBe('Loading...');
    expect(status.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('replaces the shared social, passkey and avatar ring entry point with the same seal', () => {
    const { container } = render(<RotatingRingIcon />);
    const loader = find(container, '[data-brand-loader="inline"]');

    expect(loader?.querySelector('image')).not.toBeNull();
    expect(sized(loader)).toEqual({ width: '21', height: '20' });
  });
});

describe('LazyTax loaders', () => {
  beforeEach(() => {
    setSsr('lazytax', loaderPresets.lazytax);
  });

  it('draws Wisp, round and without a tile, in the page layer', () => {
    const { container, getByRole } = render(<LoadingLayer />);
    const wisp = find(container, '[data-brand-loader="wisp"]');

    expect(wisp?.getAttribute('aria-hidden')).toBe('true');
    expect(wisp?.getAttribute('data-brand')).toBe('lazytax');
    expect(sized(wisp)).toEqual({ width: '96px', height: '96px' });
    expect(wisp?.querySelector('img')?.getAttribute('alt')).toBe('');
    expect(getByRole('status').className).not.toMatch(/container|brandcontainer/i);
    expect(getByRole('status').textContent).toBe('Loading...');
  });

  it('offers a still Wisp to visitors who ask for reduced motion', () => {
    const { container } = render(<LoadingLayer />);
    const source = container.querySelector('picture source');

    expect(source?.getAttribute('media')).toBe('(prefers-reduced-motion: reduce)');
    expect(source?.getAttribute('srcset')).toBe('wisp-still.webp');
    expect(container.querySelector('picture img')?.getAttribute('src')).toBe('wisp-moving.webp');
  });

  it('draws Wisp at the section size for a section loader', () => {
    const { container } = render(<LoadingStatus size="section" />);

    expect(sized(find(container, '[data-brand-loader="wisp"]'))).toEqual({
      width: '64px',
      height: '64px',
    });
  });

  it('draws the butterfly, with a still one for reduced motion, for inline loaders', () => {
    const { container } = render(<LoadingStatus />);
    const butterfly = find(container, '[data-brand-loader="butterfly"]');

    expect(sized(butterfly)).toEqual({ width: '24px', height: '24px' });
    expect(butterfly?.querySelector('source')?.getAttribute('srcset')).toBe('butterfly-still.webp');
    expect(butterfly?.querySelector('img')?.getAttribute('src')).toBe('butterfly-moving.webp');
  });

  it('keeps the 21x20 ring shape for the shared social, passkey and avatar entry point', () => {
    const { container } = render(<RotatingRingIcon />);

    expect(sized(find(container, '[data-brand-loader="butterfly"]'))).toEqual({
      width: '21px',
      height: '20px',
    });
  });
});

describe('Configured loaders', () => {
  it('draws exactly what the server resolved, per type, with no brand', () => {
    setSsr(undefined, {
      page: { animation: 'seal', size: 120 },
      section: { animation: 'butterfly', size: 40 },
      button: { animation: 'wisp', size: 30 },
    });
    const { container } = render(
      <>
        <LoadingLayer />
        <LoadingStatus size="section" />
        <LoadingStatus />
      </>
    );

    expect(sized(find(container, '[data-brand-loader="section"]'))).toEqual({
      width: '120',
      height: '120',
    });
    expect(sized(find(container, '[data-brand-loader="butterfly"]'))).toEqual({
      width: '40px',
      height: '40px',
    });
    expect(sized(find(container, '[data-brand-loader="wisp"]'))).toEqual({
      width: '30px',
      height: '30px',
    });
  });

  it('puts a page loader of any animation in a tile that follows its size', () => {
    setSsr(undefined, {
      ...loaderPresets.upstream,
      page: { animation: 'upstream', size: 64 },
    });
    const { getByRole } = render(<LoadingLayer />);

    expect(getByRole('status').classList.contains('container')).toBe(true);
    expect(getByRole('status').getAttribute('style')).toContain('--loader-size: 64px');
  });

  it('scales the ring entry point from the button size', () => {
    setSsr('snatcherseal', {
      ...loaderPresets.snatcherseal,
      button: { animation: 'seal', size: 48 },
    });
    const { container } = render(<RotatingRingIcon />);

    expect(sized(find(container, '[data-brand-loader]'))).toEqual({
      width: '42',
      height: '40',
    });
  });

  it('falls back to the brand preset when the server sent no loaders', () => {
    setSsr('lazytax');
    const { container } = render(<LoadingStatus />);

    expect(container.querySelector('[data-brand-loader="butterfly"]')).not.toBeNull();
  });

  it.each(['page', 'section', 'button'] as const)(
    'accepts the smallest and largest %s size',
    (type) => {
      for (const size of [loaderSizeRange.min, loaderSizeRange.max]) {
        setSsr(undefined, {
          ...loaderPresets.upstream,
          [type]: { animation: 'butterfly', size },
        });
        const { container, unmount } = render(
          type === 'page' ? (
            <LoadingLayer />
          ) : (
            <LoadingStatus size={type === 'section' ? 'section' : 'inline'} />
          )
        );

        expect(sized(find(container, '[data-brand-loader="butterfly"]')).width).toBe(`${size}px`);
        unmount();
      }
    }
  );
});
