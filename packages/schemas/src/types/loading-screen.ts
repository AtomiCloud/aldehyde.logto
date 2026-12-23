/**
 * AtomiCloud fork: the per-app loading screen. It lives inside the Logto application's own
 * `custom_data` under the key {@link loadingScreenKey}, so it needs no table, column or migration.
 *
 * ```json
 * {
 *   "loadingScreen": {
 *     "brand": "lazytax",
 *     "page":    { "animation": "wisp", "size": 96 },
 *     "section": { "size": 64 },
 *     "button":  { "image": { "src": "https://cdn.example.com/spin.webp", "still": "https://cdn.example.com/spin.png" } }
 *   }
 * }
 * ```
 *
 * Core and the Admin Console share the checks below, so what the console accepts is what core draws.
 */

/** The key inside an application's `custom_data` that holds the loading screen. */
export const loadingScreenKey = 'loadingScreen';

/** Longest picture URL accepted, in characters. */
export const loaderImageUrlMaxLength = 2048;

// Allow-list, not a block-list: nothing outside these characters can reach a page, so no quote,
// angle bracket, backslash, space, control character, brace or `#` fragment ever gets through.
const urlChars = '[A-Za-z0-9._~!$&()*+,;=:@%/-]';
const label = '[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?';
const httpsUrlPattern = new RegExp(
  `^https://(?<host>${label}(?:\\.${label})+)(?::(?<port>\\d{1,5}))?(?:/${urlChars}*)?(?:\\?(?:${urlChars}|\\?)*)?$`
);

/** A picture URL that passed the check, in its canonical form; or the reason it did not. */
export type LoaderImageUrlResult =
  | { url: string; problem?: undefined }
  | { url?: undefined; problem: string };

const maxPort = 65_535;
const shapeProblem =
  'the picture URL must be https://<domain name>[:port]/<path> with plain characters only';

/** An IP address, or a name that cannot be a real top level: no use to a visitor, and risky. */
const isNumericHost = (host: string) =>
  /^[\d.]+$/.test(host) || /^\d+$/.test(host.split('.').at(-1) ?? '');

/** The reason a trimmed URL does not have the plain shape, or `undefined` when it does. */
const findShapeProblem = (raw: string): string | undefined => {
  if (raw.length === 0 || raw.length > loaderImageUrlMaxLength) {
    return `the picture URL must be 1 to ${loaderImageUrlMaxLength} characters`;
  }

  const groups = httpsUrlPattern.exec(raw)?.groups;

  if (!groups?.host || Number(groups.port ?? 0) > maxPort) {
    return shapeProblem;
  }

  return isNumericHost(groups.host)
    ? 'the picture URL must use a domain name, not an IP address'
    : undefined;
};

/**
 * Checks the URL of a loader picture. Only absolute `https:` URLs to a named host (a dotted domain,
 * never an IP address or `localhost`) qualify, with no username or password, no fragment and no
 * characters that could leave an HTML attribute or a style rule. The page draws it through an `<img>`
 * only, so an SVG cannot run scripts. Core never fetches it.
 */
export const checkLoaderImageUrl = (value: unknown): LoaderImageUrlResult => {
  if (typeof value !== 'string') {
    return { problem: 'the picture URL must be a string' };
  }

  const raw = value.trim();
  const problem = findShapeProblem(raw);

  if (problem) {
    return { problem };
  }

  // The pattern already excludes these; the parser is a second, independent check.
  try {
    const { href, protocol, username, password, hash } = new URL(raw);

    return protocol === 'https:' && !username && !password && !hash
      ? { url: href }
      : { problem: shapeProblem };
  } catch {
    return { problem: 'the picture URL is not a valid URL' };
  }
};

const sourcePattern =
  /^(?:(?<scheme>[a-z][\d+.a-z-]*):\/\/)?(?<host>[^/:]+)(?::(?<port>[\d*]+))?(?:\/.*)?$/i;

/** Whether the host and port parts of a CSP source expression allow the URL. */
const isAllowedByHostSource = (source: string, url: URL): boolean => {
  const { scheme, host, port } = sourcePattern.exec(source)?.groups ?? {};

  if (!host || (scheme && `${scheme.toLowerCase()}:` !== url.protocol)) {
    return false;
  }

  // The picture is https, so an empty port is 443; a source without a port means the default one.
  const urlPort = url.port || '443';

  if (port ? port !== '*' && port !== urlPort : urlPort !== '443') {
    return false;
  }

  return host.startsWith('*.')
    ? url.hostname.endsWith(host.slice(1).toLowerCase())
    : host.toLowerCase() === url.hostname;
};

/** Whether one CSP source expression allows the (already checked, canonical) URL. */
const isAllowedBySource = (source: string, url: URL): boolean => {
  if (source === '*') {
    return true;
  }

  if (source.endsWith(':')) {
    return source.toLowerCase() === url.protocol;
  }

  return !source.startsWith("'") && isAllowedByHostSource(source, url);
};

/**
 * Checks a CSP `img-src` against a picture URL, for the page that will draw it. `undefined` means
 * the page sent no such policy, which allows everything. Understands `*`, scheme sources (`https:`),
 * host sources with or without a scheme, a port (the default https port may be written ':443') and a
 * `*.` wildcard, and `'none'`; falls back to `default-src` when `img-src` is missing. It is NOT a full
 * CSP engine: it ignores path restrictions of a source and has no notion of the page's own origin
 * (`'self'`), so it can only drop a picture the browser would also block or let one through that the
 * browser then blocks. The browser has the last word, and a picture it refuses falls back to the
 * animation on the page.
 */
export const isImageAllowedByCsp = (policy: string | undefined, imageUrl: string): boolean => {
  if (!policy) {
    return true;
  }

  const directives = new Map(
    policy
      .split(';')
      .map((part) => part.trim().split(/\s+/))
      .filter(([name]) => Boolean(name))
      .map(([name = '', ...sources]) => [name.toLowerCase(), sources] as const)
  );
  const sources = directives.get('img-src') ?? directives.get('default-src');

  if (!sources) {
    return true;
  }

  const url = new URL(imageUrl);

  return sources.some((source) => isAllowedBySource(source, url));
};
