import RequestError from './index.js';

/** AtomiCloud fork: the refusal names the provider, so the words fit the button that was pressed. */
export const buildProviderAlreadyLinkedError = (target: string) =>
  new RequestError({
    code: 'user.social_provider_already_linked',
    status: 422,
    provider: target.charAt(0).toUpperCase() + target.slice(1),
  });
