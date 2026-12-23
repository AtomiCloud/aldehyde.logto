import { describe, expect, it } from 'vitest';

import {
  checkLoaderImageUrl,
  isImageAllowedByCsp,
  loaderImageUrlMaxLength,
  loadingScreenKey,
} from './loading-screen.js';

describe('loadingScreenKey', () => {
  it('is the key inside custom_data', () => {
    expect(loadingScreenKey).toBe('loadingScreen');
  });
});

describe('checkLoaderImageUrl()', () => {
  it.each([
    'https://cdn.example.com/loader.webp',
    'https://cdn.example.com/a/b/spin.gif?v=3&x=1',
    'https://cdn.example.com:8443/spin.svg',
    'https://cdn.example.com:443/spin.svg',
    'https://a.b.example.co.uk/path-with_chars~.png',
    'https://cdn.example.com/spin%20ner.png',
    'https://xn--bcher-kva.example/spin.png',
    '  https://cdn.example.com/loader.webp  ',
  ])('accepts %p', (value) => {
    const result = checkLoaderImageUrl(value);
    expect(result.problem).toBeUndefined();
    expect(result.url).toBe(new URL(value.trim()).href);
  });

  it.each([
    ['http, not https', 'http://cdn.example.com/a.png'],
    // eslint-disable-next-line no-script-url
    ['a script URL', 'javascript:alert(1)'],
    ['a data URL', 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='],
    ['a blob URL', 'blob:https://cdn.example.com/1234'],
    ['a protocol-relative URL', '//cdn.example.com/a.png'],
    ['a relative path', '/loader.png'],
    ['a username and password', 'https://user:pass@cdn.example.com/a.png'],
    ['a username only', 'https://user@cdn.example.com/a.png'],
    ['a fragment', 'https://cdn.example.com/a.png#x'],
    ['an IPv4 address', 'https://127.0.0.1/a.png'],
    ['a decimal IP address', 'https://2130706433/a.png'],
    ['an IPv6 address', 'https://[::1]/a.png'],
    ['localhost', 'https://localhost/a.png'],
    ['a single-label host', 'https://intranet/a.png'],
    ['a numeric top level', 'https://example.123/a.png'],
    ['a port above 65535', 'https://cdn.example.com:70000/a.png'],
    ['a double quote', 'https://cdn.example.com/a".png'],
    ['a single quote', "https://cdn.example.com/a'.png"],
    ['an angle bracket', 'https://cdn.example.com/a<script>.png'],
    ['a closing tag', 'https://cdn.example.com/</script>'],
    ['a backslash', 'https://cdn.example.com\\a.png'],
    ['a space inside', 'https://cdn.example.com/a b.png'],
    ['a newline', 'https://cdn.example.com/a\n.png'],
    ['a tab', 'https://cdn.example.com/a\t.png'],
    ['a CSS escape', 'https://cdn.example.com/a{b}.png'],
    ['a parenthesis-free CSS url break', 'https://cdn.example.com/a|b.png'],
    ['a non-ASCII host', 'https://bücher.example/a.png'],
    ['an empty host label', 'https://cdn..example.com/a.png'],
    ['a trailing dot host', 'https://example.com./a.png'],
    ['an uppercase scheme with spaces', 'HTTPS ://cdn.example.com/a.png'],
    ['an empty string', ''],
    ['only spaces', '   '],
  ])('rejects %s', (_label, value) => {
    const result = checkLoaderImageUrl(value);
    expect(result.url).toBeUndefined();
    expect(result.problem).toEqual(expect.any(String));
  });

  it.each([undefined, null, 5, true, {}, [], ['https://cdn.example.com/a.png']])(
    'rejects the non-string %p',
    (value) => {
      expect(checkLoaderImageUrl(value).url).toBeUndefined();
    }
  );

  it('rejects a URL over the length limit', () => {
    const long = `https://cdn.example.com/${'a'.repeat(loaderImageUrlMaxLength)}`;
    expect(checkLoaderImageUrl(long).url).toBeUndefined();
    expect(checkLoaderImageUrl(long.slice(0, loaderImageUrlMaxLength)).url).toBeDefined();
  });

  it('gives a URL that cannot leave an attribute, a script or a style rule', () => {
    const { url } = checkLoaderImageUrl('https://cdn.example.com/a.png?x=1&y=2');
    expect(url).not.toMatch(/[\s"#'<>\\{}]/);
  });
});

describe('isImageAllowedByCsp()', () => {
  const image = 'https://cdn.example.com/a.png';

  it('allows everything when the page sends no policy', () => {
    expect(isImageAllowedByCsp(undefined, image)).toBe(true);
    expect(isImageAllowedByCsp('', image)).toBe(true);
  });

  it('allows any https picture for the experience page img-src', () => {
    expect(isImageAllowedByCsp("img-src 'self' data: https: blob:", image)).toBe(true);
  });

  it.each([
    ["img-src 'self' data:", false],
    ["img-src 'none'", false],
    ['img-src http:', false],
    ['img-src *', true],
    ['img-src https://cdn.example.com', true],
    ['img-src cdn.example.com', true],
    ['img-src https://*.example.com', true],
    ['img-src *.example.com', true],
    ['img-src https://example.com', false],
    ['img-src https://other.example.org', false],
    ['img-src https://cdn.example.com:8443', false],
    ['img-src https://cdn.example.com:*', true],
    ['img-src https://cdn.example.com:443', true],
    ['img-src cdn.example.com:443', true],
    ['img-src https://cdn.example.com/a.png', true],
    ["default-src 'self'", false],
    ["default-src 'self'; img-src https:", true],
    ["default-src https:; img-src 'none'", false],
    ["script-src 'self'", true],
  ])('reads the policy %p as %p', (policy, expected) => {
    expect(isImageAllowedByCsp(policy, image)).toBe(expected);
  });

  it('treats an explicit :443 like the default https port', () => {
    const explicit = checkLoaderImageUrl('https://cdn.example.com:443/a.png').url ?? '';

    expect(explicit).toBe('https://cdn.example.com/a.png');
    expect(isImageAllowedByCsp('img-src https://cdn.example.com', explicit)).toBe(true);
    expect(isImageAllowedByCsp('img-src https://cdn.example.com:443', explicit)).toBe(true);
    expect(isImageAllowedByCsp('img-src https://cdn.example.com:8443', explicit)).toBe(false);
    expect(
      isImageAllowedByCsp('img-src https://cdn.example.com', 'https://cdn.example.com:8443/a.png')
    ).toBe(false);
  });

  it('does not let a wildcard host match the bare domain or a lookalike', () => {
    expect(isImageAllowedByCsp('img-src https://*.example.com', 'https://example.com/a.png')).toBe(
      false
    );
    expect(
      isImageAllowedByCsp('img-src https://*.example.com', 'https://evilexample.com/a.png')
    ).toBe(false);
  });
});
