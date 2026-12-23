import {
  type ExperienceBrand,
  type ExperienceLoaders,
  type LoaderImage,
  loaderPresets,
} from '@logto/schemas';
import { act, fireEvent, render } from '@testing-library/react';

import { setupI18nForTesting } from '@/jest.setup';
import RotatingRingIcon from '@/shared/components/Button/RotatingRingIcon';
import { resetLoaderImageFailures } from '@/shared/utils/loader-image';

import LoadingLayer, { LoadingIcon, LoadingStatus } from '.';

jest.mock('@/assets/images/wisp-loader.webp', () => 'wisp-moving.webp');
jest.mock('@/assets/images/wisp-loader-still.webp', () => 'wisp-still.webp');

const pictureSelector = 'img[referrerpolicy="no-referrer"]';

const image = {
  src: 'https://cdn.example.com/spin.webp',
  still: 'https://cdn.example.com/spin.png',
};

const setSsr = (brand: ExperienceBrand | undefined, loaders: ExperienceLoaders) => {
  // eslint-disable-next-line @silverhand/fp/no-mutation -- tests stage the SSR global
  window.logtoSsr = { brand, loaders } as unknown as typeof logtoSsr;
};

const withImage = (
  type: 'page' | 'section' | 'button',
  setting: Partial<ExperienceLoaders['page']> & { image: LoaderImage },
  brand?: ExperienceBrand
) => {
  const base = loaderPresets[brand ?? 'upstream'];
  setSsr(brand, { ...base, [type]: { ...base[type], ...setting } });
};

beforeAll(async () => {
  await setupI18nForTesting({
    translation: { account_center: { sessions: { loading: 'Loading...' } } },
  });
});

beforeEach(() => {
  resetLoaderImageFailures();
});

describe('an app’s own loader picture', () => {
  it('draws the picture through an img, decoratively, with its box sized up front', () => {
    withImage('page', { size: 80, image });
    const { container } = render(<LoadingLayer />);
    const box = container.querySelector<HTMLElement>('[data-brand-loader="image"]');
    const img = box?.querySelector('img');

    expect(img?.getAttribute('src')).toBe(image.src);
    expect(img?.getAttribute('alt')).toBe('');
    expect(img?.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(box?.getAttribute('aria-hidden')).toBe('true');
    // No layout shift: the box has its size before the picture arrives
    expect(box?.style.width).toBe('80px');
    expect(box?.style.height).toBe('80px');
  });

  it('puts the still in a reduced-motion source and nothing else about it in the page', () => {
    withImage('page', { size: 80, image });
    const { container } = render(<LoadingLayer />);
    const source = container.querySelector('source');

    expect(source?.getAttribute('media')).toBe('(prefers-reduced-motion: reduce)');
    expect(source?.getAttribute('srcset')).toBe(image.still);
  });

  it('has no source at all when the app gave no still', () => {
    withImage('page', { size: 80, image: { src: image.src } });
    const { container } = render(<LoadingLayer />);

    expect(container.querySelector('source')).toBeNull();
    expect(container.querySelector('img')?.getAttribute('src')).toBe(image.src);
  });

  it('never puts the URL in a style, an inline style or a CSS variable', () => {
    withImage('page', { size: 80, image });
    const { container } = render(<LoadingLayer />);
    const styled = [...container.querySelectorAll('[style]')].map((node) =>
      node.getAttribute('style')
    );

    expect(styled.join(' ')).not.toContain('cdn.example.com');
    expect(styled.join(' ')).not.toContain('url(');
    expect(container.querySelector('style')).toBeNull();
  });

  it('draws no tile once the page picture is on screen, but keeps the status text for readers', () => {
    withImage('page', { size: 80, image });
    const { container, getByRole } = render(<LoadingLayer />);

    fireEvent.load(container.querySelector(pictureSelector)!);

    expect(getByRole('status').classList.contains('clearTile')).toBe(true);
    expect(getByRole('status').textContent).toBe('Loading...');
    expect(getByRole('status').getAttribute('style')).toContain('--loader-size: 80px');
  });

  it('draws it for sections, inline spots and the ring entry point, at their sizes', () => {
    withImage('section', { size: 64, image });
    expect(
      render(<LoadingStatus size="section" />).container.querySelector<HTMLElement>(
        '[data-brand-loader="image"]'
      )?.style.width
    ).toBe('64px');

    withImage('button', { size: 24, image }, 'lazytax');
    const ring = render(<RotatingRingIcon />).container.querySelector<HTMLElement>(
      '[data-brand-loader="image"]'
    );
    // The ring spot keeps its 21x20 shape
    expect([ring?.style.width, ring?.style.height]).toEqual(['21px', '20px']);
  });

  it('draws it in the upstream ring spot too (an upstream animation underneath)', () => {
    withImage('button', { size: 32, image });
    const { container } = render(<RotatingRingIcon />);

    expect(container.querySelector('[data-brand-loader="image"]')).not.toBeNull();
    expect(container.querySelector('.icon')).toBeNull();
  });

  describe('when the picture fails to load', () => {
    it('draws the animation underneath, in the same box', () => {
      withImage('page', { size: 96, image }, 'lazytax');
      const { container } = render(<LoadingLayer />);

      fireEvent.error(container.querySelector(pictureSelector)!);

      expect(container.querySelector('[data-brand-loader="image"]')).toBeNull();
      const wisp = container.querySelector<HTMLElement>('[data-brand-loader="wisp"]');
      expect([wisp?.style.width, wisp?.style.height]).toEqual(['96px', '96px']);
      expect(container.querySelector('img')?.getAttribute('src')).toBe('wisp-moving.webp');
    });

    it('draws the upstream spinner in its tile when upstream was underneath', () => {
      withImage('page', { size: 32, image });
      const { container, getByRole } = render(<LoadingLayer />);

      // The tile of the animation underneath is there from the start, and stays
      expect(getByRole('status').classList.contains('container')).toBe(true);
      fireEvent.error(container.querySelector(pictureSelector)!);

      expect(container.querySelector('.upstreamLoadingIcon')).not.toBeNull();
      expect(getByRole('status').classList.contains('container')).toBe(true);
      expect(getByRole('status').classList.contains('clearTile')).toBe(false);
    });

    it('remembers it, so the next loader on the page does not ask for the broken file again', () => {
      withImage('button', { size: 24, image }, 'lazytax');
      const first = render(<LoadingIcon type="button" />);

      fireEvent.error(first.container.querySelector(pictureSelector)!);
      first.unmount();

      const second = render(<LoadingIcon type="button" />);
      expect(second.container.querySelector('[data-brand-loader="image"]')).toBeNull();
      expect(second.container.querySelector('[data-brand-loader="butterfly"]')).not.toBeNull();
    });

    it('updates a loader that is already on screen, whichever loader reported it', () => {
      withImage('button', { size: 24, image }, 'lazytax');
      const { container } = render(
        <>
          <LoadingIcon type="button" />
          <LoadingIcon type="button" />
        </>
      );

      const [firstImage] = container.querySelectorAll(pictureSelector);
      act(() => {
        fireEvent.error(firstImage!);
      });

      expect(container.querySelectorAll('[data-brand-loader="image"]')).toHaveLength(0);
      expect(container.querySelectorAll('[data-brand-loader="butterfly"]')).toHaveLength(2);
    });
  });

  describe('while the picture is still loading', () => {
    it('draws the animation underneath at once, with the picture waiting invisible', () => {
      withImage('page', { size: 96, image }, 'lazytax');
      const { container } = render(<LoadingLayer />);
      const box = container.querySelector<HTMLElement>('[data-brand-loader="image"]');
      const wisp = box?.querySelector<HTMLElement>('[data-brand-loader="wisp"]');

      expect(box?.getAttribute('data-image-status')).toBe('pending');
      expect([wisp?.style.width, wisp?.style.height]).toEqual(['96px', '96px']);
      expect(container.querySelector('img.imageWaiting')?.getAttribute('src')).toBe(image.src);
    });

    it('swaps to the picture when it has loaded, in the same box', () => {
      withImage('page', { size: 96, image }, 'lazytax');
      const { container } = render(<LoadingLayer />);

      fireEvent.load(container.querySelector(pictureSelector)!);

      const box = container.querySelector<HTMLElement>('[data-brand-loader="image"]');
      expect(box?.getAttribute('data-image-status')).toBe('loaded');
      expect(container.querySelector('[data-brand-loader="wisp"]')).toBeNull();
      expect(container.querySelector('img.imageWaiting')).toBeNull();
      expect([box?.style.width, box?.style.height]).toEqual(['96px', '96px']);
    });

    it('keeps the footprint of the page tile: pending, loaded and failed all have the same box', () => {
      withImage('page', { size: 48, image }, 'snatcherseal');
      const { container, getByRole } = render(<LoadingLayer />);

      expect(getByRole('status').classList.contains('brandContainer')).toBe(true);
      fireEvent.load(container.querySelector(pictureSelector)!);
      // Same size class, only the tile colour goes away
      expect(getByRole('status').classList.contains('brandContainer')).toBe(true);
      expect(getByRole('status').classList.contains('clearTile')).toBe(true);
    });

    it('shows a picture that loaded before at once in the next loader', () => {
      withImage('button', { size: 24, image }, 'lazytax');
      const first = render(<LoadingIcon type="button" />);

      fireEvent.load(first.container.querySelector(pictureSelector)!);
      first.unmount();

      const second = render(<LoadingIcon type="button" />);
      expect(second.container.querySelector('[data-brand-loader="wisp"]')).toBeNull();
      expect(second.container.querySelector('img.imageWaiting')).toBeNull();
    });

    it('falls back for good if the picture fails after being pending', () => {
      withImage('button', { size: 24, image }, 'lazytax');
      const { container } = render(<LoadingIcon type="button" />);

      fireEvent.error(container.querySelector(pictureSelector)!);

      expect(container.querySelector('[data-brand-loader="image"]')).toBeNull();
      expect(container.querySelector('[data-brand-loader="butterfly"]')).not.toBeNull();
    });
  });

  it('does not touch the loaders of a page without a picture', () => {
    setSsr('lazytax', loaderPresets.lazytax);
    const { container } = render(<LoadingLayer />);

    expect(container.querySelector('[data-brand-loader="image"]')).toBeNull();
    expect(container.querySelector('[data-brand-loader="wisp"]')).not.toBeNull();
  });
});
