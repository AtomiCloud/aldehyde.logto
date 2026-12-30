import { appendPath } from '@silverhand/essentials';
import { type HTTPRequest } from 'puppeteer';

import ExpectConsole from '#src/ui-helpers/expect-console.js';
import { devFeatureTest } from '#src/utils.js';

describe('error handling', () => {
  devFeatureTest.it('should handle dynamic import errors', async () => {
    const expectConsole = new ExpectConsole(await browser.newPage());
    const { page } = expectConsole;
    const path = appendPath(expectConsole.options.endpoint, 'console/__internal__/import-error');

    // Count the document requests as the page makes them. A trace of the browser may miss events on a busy machine.
    const documentLoads = new Set<HTTPRequest>();
    page.on('request', (request) => {
      if (
        request.isNavigationRequest() &&
        request.frame() === page.mainFrame() &&
        request.method() === 'GET' &&
        request.url() === path.href
      ) {
        documentLoads.add(request);
      }
    });

    await expectConsole.navigateTo(path);

    // Show the error message
    await Promise.all([
      expectConsole.toMatchElement('label', {
        text: 'Oops! Something went wrong.',
      }),
      expectConsole.toMatchElement('span', {
        text: 'Failed to fetch dynamically imported module',
      }),
      expectConsole.toMatchElement('button', {
        text: 'Try again',
      }),
    ]);

    // Reloaded once before the error message is shown
    expect(documentLoads.size).toBe(2);
  });
});
