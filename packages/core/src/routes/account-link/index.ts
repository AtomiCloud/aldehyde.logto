/* eslint-disable max-lines -- the five steps belong together */
/**
 * AtomiCloud fork: the way of a user who connects a social account in the account center, with
 * `ACCOUNT_LINK_ONLY`: the application hands the user over, the page hands that value in for its grant
 * and reads who it is, asks for a code, gives it back, goes to the provider, comes back, links.
 *
 * The hand-over and its grant are in queries/account-link-launches.ts, and `koaAccountLinkOnly` checks
 * the grant of every request. All steps from the code on belong to one attempt of that grant
 * (queries/account-link-attempts.ts) of one user in one session. A recent sign-in or any other proof
 * of the user counts for nothing here.
 *
 * The paths are those of upstream, whose own handlers are registered later. A handler here never
 * calls `next()`, or the one of upstream would run as well.
 */
import { appInsights } from '@logto/app-insights/node';
import { TemplateType } from '@logto/connector-kit';
import {
  AccountCenterControlValue,
  ConnectorType,
  emailCodeVerificationRecordDataGuard,
  SentinelActivityAction,
  SignInIdentifier,
  socialVerificationRecordDataGuard,
  VerificationType,
  type Identity,
  type JsonObject,
} from '@logto/schemas';
import { generateStandardId } from '@logto/shared';
import { trySafe } from '@silverhand/essentials';
import { koaBody } from 'koa-body';
import { z } from 'zod';

import {
  buildAccountLinkExpiredError,
  buildAccountLinkOtherUserError,
  buildAccountLinkRefusedError,
  buildAccountLinkStartAgainError,
  buildAccountLinkTryAgainError,
} from '#src/errors/RequestError/account-link.js';
import RequestError from '#src/errors/RequestError/index.js';
import { buildProviderAlreadyLinkedError } from '#src/errors/RequestError/provider-already-linked.js';
import { buildVerificationRecordByIdAndType } from '#src/libraries/verification.js';
import type { WithAuthContext } from '#src/middleware/koa-auth/index.js';
import koaGuard from '#src/middleware/koa-guard.js';
import { expirationTime } from '#src/queries/verification-records.js';
import { buildMessageRateGuard, withMessageRateGuard } from '#src/sentinel/message-rate-guard.js';
import { type AccountLinkConfig } from '#src/utils/account-link-config.js';
import { assertFirstPartyClient } from '#src/utils/assert-first-party-client.js';
import assertThat from '#src/utils/assert-that.js';
import { isOneMailbox } from '#src/utils/one-mailbox.js';
import { buildAppInsightsTelemetry } from '#src/utils/request.js';

import { accountApiPrefix } from '../account/constants.js';
import koaAccountCenter, {
  type WithAccountCenterContext,
} from '../account/middlewares/koa-account-center.js';
import { withSentinel } from '../experience/classes/libraries/sentinel-guard.js';
import { createNewCodeVerificationRecord } from '../experience/classes/verifications/code-verification.js';
import { SocialVerification } from '../experience/classes/verifications/social-verification.js';
import type { UserRouter, RouterInitArgs } from '../types.js';
import { verificationApiPrefix } from '../verification/index.js';

const buildForbiddenError = () => new RequestError({ code: 'auth.forbidden', status: 403 });

const launchGuard = z.object({ launch: z.string().min(1).max(64) });
/** Not a value that was ever given out, so handing it in is refused like any other wrong one. */
const noLaunch = { launch: '' };

const emailIdentifierGuard = z.object({
  type: z.literal(SignInIdentifier.Email),
  value: z.string().min(1),
});

/** What a verification record keeps in the database next to its ID. */
const toProof = <T extends { id: string }>({ id, ...rest }: T) => ({
  id,
  // Leaves out what is undefined, as the database does
  // eslint-disable-next-line no-restricted-syntax -- it is JSON by nature
  data: JSON.parse(JSON.stringify(rest)) as JsonObject,
});

/** The social account of two proofs that the write has just used up. */
const readIdentity = ({
  code,
  social,
  email,
}: {
  code: JsonObject;
  social: JsonObject;
  email: string;
}): Identity => {
  const codeProof = emailCodeVerificationRecordDataGuard.omit({ id: true }).safeParse(code);
  const socialProof = socialVerificationRecordDataGuard.omit({ id: true }).safeParse(social);

  assertThat(
    codeProof.success &&
      codeProof.data.verified &&
      codeProof.data.templateType === TemplateType.UserPermissionValidation &&
      codeProof.data.identifier.value === email &&
      socialProof.success &&
      socialProof.data.socialUserInfo,
    buildAccountLinkExpiredError()
  );

  const { socialUserInfo } = socialProof.data;

  return { userId: socialUserInfo.id, details: socialUserInfo };
};

export default function accountLinkRoutes<T extends UserRouter>(
  router: T,
  tenant: RouterInitArgs<T>[1],
  { target }: AccountLinkConfig
) {
  const { queries, libraries, sentinel, envSet } = tenant;
  const { accountLinkAttempts, accountLinkGates, accountLinkLaunches, users } = queries;

  /** Who asks: the user in a session, through an application of the tenant that may link accounts. */
  const getOwner = async ({ auth, accountCenter }: WithAuthContext & WithAccountCenterContext) => {
    const { id: userId, sessionUid, clientId, accountLinkLaunchId: launchId } = auth;

    assertThat(
      accountCenter.fields.social === AccountCenterControlValue.Edit,
      'account_center.field_not_editable'
    );
    await assertFirstPartyClient(queries, clientId);
    assertThat(sessionUid, buildForbiddenError());
    assertThat(launchId, buildAccountLinkStartAgainError());

    return { userId, sessionUid, target, launchId };
  };

  router.post(
    `${accountApiPrefix}/link-launches`,
    koaAccountCenter(queries),
    koaGuard({
      body: z.object({ purpose: z.literal(target) }),
      response: z.object({ launch: z.string() }),
      status: [201, 400, 401, 403, 503],
    }),
    async (ctx) => {
      assertThat(await accountLinkGates.isOpen(), buildAccountLinkTryAgainError());

      ctx.set('Cache-Control', 'no-store');
      ctx.body = { launch: await accountLinkLaunches.create(ctx.auth.id, target) };
      ctx.status = 201;
    }
  );

  router.post(
    `${accountApiPrefix}/link-launches/redeem`,
    koaAccountCenter(queries),
    // Every try ends the grants that this session had before. So whatever comes is handed in, and the
    // guard has no word about the body: it would answer before that.
    koaBody({
      onError: () => {
        // The body stays empty
      },
    }),
    koaGuard({
      response: z.object({ grant: z.string(), expiresAt: z.string() }),
      status: [200, 401, 403, 503],
    }),
    async (ctx) => {
      const { id: userId, sessionUid } = ctx.auth;
      assertThat(sessionUid, buildForbiddenError());

      const body = launchGuard.safeParse(ctx.request.body);
      const { launch } = body.success ? body.data : noLaunch;
      const redeemed = await accountLinkLaunches.redeem({ userId, sessionUid, target, launch });

      assertThat(redeemed.result !== 'other_user', buildAccountLinkOtherUserError());
      assertThat(redeemed.result !== 'closed', buildAccountLinkTryAgainError());
      assertThat(redeemed.result === 'granted', buildAccountLinkStartAgainError());

      ctx.set('Cache-Control', 'no-store');
      ctx.body = {
        grant: redeemed.grant,
        expiresAt: new Date(redeemed.expiresAt).toISOString(),
      };
    }
  );

  // The one read of the page, in place of the profile of upstream, and only what the page needs. The
  // grant decides about it and no scope of the token: the page asks for none, see `oidc/init.ts`.
  router.get(
    accountApiPrefix,
    koaAccountCenter(queries),
    koaGuard({
      response: z.object({
        id: z.string(),
        primaryEmail: z.string().optional(),
        isLinked: z.boolean(),
      }),
      status: [200, 401, 403],
    }),
    async (ctx) => {
      const { userId } = await getOwner(ctx);
      const { primaryEmail, identities } = await users.findUserById(userId);

      ctx.set('Cache-Control', 'no-store');
      ctx.body = {
        id: userId,
        // The page says to a user without it that no code can be sent
        ...(primaryEmail && isOneMailbox(primaryEmail) && { primaryEmail }),
        isLinked: Boolean(identities[target]),
      };
    }
  );

  router.post(
    `${verificationApiPrefix}/verification-code`,
    koaAccountCenter(queries),
    koaGuard({
      body: z.object({
        identifier: emailIdentifierGuard,
        templateType: z.literal(TemplateType.UserPermissionValidation).optional(),
      }),
      response: z.object({ verificationRecordId: z.string(), expiresAt: z.string() }),
      status: [201, 400, 401, 403, 422, 429, 501, 503],
    }),
    async (ctx) => {
      const owner = await getOwner(ctx);
      const { value: email } = ctx.guard.body.identifier;
      const user = await users.findUserById(owner.userId);

      assertThat(email === user.primaryEmail && isOneMailbox(email), buildForbiddenError());
      assertThat(!user.identities[target], buildProviderAlreadyLinkedError(target));
      assertThat(await accountLinkGates.isOpen(), buildAccountLinkTryAgainError());

      const code = createNewCodeVerificationRecord(
        libraries,
        queries,
        { type: SignInIdentifier.Email, value: email },
        TemplateType.UserPermissionValidation
      );
      const emailContext = await libraries.passcodes.buildVerificationCodeContext(
        { user, applicationId: ctx.auth.clientId },
        ctx
      );
      const messageRateLimit = {
        action: SentinelActivityAction.VerificationCodeSend,
        recipient: email,
      };

      await withMessageRateGuard(
        await buildMessageRateGuard(queries),
        {
          ...messageRateLimit,
          onRateLimited: () => {
            ctx.appendExceptionHookContext('Message.RateLimited', messageRateLimit);
          },
        },
        async () => code.sendVerificationCode({ ...ctx.emailI18n, ...emailContext })
      );

      const { createdAt } = await accountLinkAttempts.start({
        ...owner,
        id: generateStandardId(),
        email,
        codeRecord: toProof(code.toJson()),
      });
      await accountLinkAttempts.cleanUp();

      ctx.body = {
        verificationRecordId: code.id,
        expiresAt: new Date(createdAt + expirationTime).toISOString(),
      };
      ctx.status = 201;
    }
  );

  router.post(
    `${verificationApiPrefix}/verification-code/verify`,
    koaAccountCenter(queries),
    koaGuard({
      body: z.object({
        identifier: emailIdentifierGuard,
        verificationId: z.string(),
        code: z.string(),
      }),
      response: z.object({ verificationRecordId: z.string() }),
      status: [200, 400, 401, 403, 429, 501],
    }),
    async (ctx) => {
      const { identifier, verificationId, code } = ctx.guard.body;
      const attempt = await accountLinkAttempts.findOpen(await getOwner(ctx));

      assertThat(
        attempt?.codeVerificationId === verificationId &&
          !attempt.codeVerifiedAt &&
          attempt.email === identifier.value,
        buildAccountLinkExpiredError()
      );

      const record = await buildVerificationRecordByIdAndType({
        type: VerificationType.EmailVerificationCode,
        id: verificationId,
        queries,
        libraries,
      });

      await withSentinel(
        {
          ctx,
          sentinel,
          queries,
          action: SentinelActivityAction.VerificationCode,
          identifier,
          payload: { verificationId },
        },
        record.verify(identifier, code)
      );
      await accountLinkAttempts.setCodeVerified(
        attempt.id,
        attempt.userId,
        toProof(record.toJson())
      );

      ctx.body = { verificationRecordId: verificationId };
    }
  );

  router.post(
    `${verificationApiPrefix}/social`,
    koaAccountCenter(queries),
    koaGuard({
      body: z.object({
        connectorId: z.string(),
        state: z.string().min(1),
        redirectUri: z.string(),
      }),
      response: z.object({
        verificationRecordId: z.string(),
        authorizationUri: z.string(),
        expiresAt: z.string(),
      }),
      status: [201, 400, 401, 403, 404, 422],
    }),
    async (ctx) => {
      const { connectorId, state, redirectUri } = ctx.guard.body;
      const owner = await getOwner(ctx);
      const connector = await libraries.socials.getConnector(connectorId);

      assertThat(
        connector.type === ConnectorType.Social && connector.metadata.target === target,
        buildForbiddenError()
      );
      // The callback of this connector on our own origin, which the account page uses. No other one.
      assertThat(
        redirectUri === `${envSet.endpoint.origin}/callback/${connector.dbEntry.id}`,
        buildForbiddenError()
      );

      const attempt = await accountLinkAttempts.findOpen(owner);
      assertThat(attempt?.codeVerifiedAt, buildAccountLinkExpiredError());

      const record = SocialVerification.create(libraries, queries, connectorId);
      const authorizationUri = await record.createAuthorizationUrl(
        ctx,
        tenant,
        { state, redirectUri },
        'verificationRecord'
      );
      const { connectorSession, ...data } = record.toJson();

      await accountLinkAttempts.startSocial(
        attempt.id,
        owner.userId,
        // The answer of the provider has to come back with these, see the next step
        toProof({ ...data, connectorSession: { ...connectorSession, state, redirectUri } })
      );

      ctx.body = {
        verificationRecordId: record.id,
        authorizationUri,
        expiresAt: new Date(attempt.createdAt + expirationTime).toISOString(),
      };
      ctx.status = 201;
    }
  );

  router.post(
    `${verificationApiPrefix}/social/verify`,
    koaAccountCenter(queries),
    koaGuard({
      body: z.object({
        verificationRecordId: z.string(),
        // Only the answer to the redirect. An ID token (Google One Tap) is dropped here: it may
        // come from anywhere, so it is no proof of this attempt.
        connectorData: z.object({ code: z.string(), state: z.string(), redirectUri: z.string() }),
      }),
      response: z.object({ verificationRecordId: z.string() }),
      status: [200, 400, 401, 403, 404, 422, 502],
    }),
    async (ctx) => {
      const { verificationRecordId, connectorData } = ctx.guard.body;
      const attempt = await accountLinkAttempts.findOpen(await getOwner(ctx));

      assertThat(
        attempt?.codeVerifiedAt &&
          attempt.socialVerificationId === verificationRecordId &&
          !attempt.socialVerifiedAt,
        buildAccountLinkExpiredError()
      );

      const record = await buildVerificationRecordByIdAndType({
        type: VerificationType.Social,
        id: verificationRecordId,
        queries,
        libraries,
      });
      const { state, redirectUri } = record.connectorSession;

      assertThat(
        connectorData.state === state && connectorData.redirectUri === redirectUri,
        buildAccountLinkExpiredError()
      );

      await record.verify(ctx, tenant, connectorData, 'verificationRecord');
      await accountLinkAttempts.setSocialVerified(
        attempt.id,
        attempt.userId,
        toProof(record.toJson())
      );

      ctx.body = { verificationRecordId };
    }
  );

  router.post(
    `${accountApiPrefix}/identities`,
    koaAccountCenter(queries),
    koaGuard({
      body: z.object({ newIdentifierVerificationRecordId: z.string() }),
      status: [204, 400, 401, 403, 422, 503],
    }),
    async (ctx) => {
      const { newIdentifierVerificationRecordId: socialVerificationId } = ctx.guard.body;
      const owner = await getOwner(ctx);
      const { userId } = owner;
      const attempt = await accountLinkAttempts.findOpen(owner);

      assertThat(
        attempt?.email &&
          attempt.codeVerifiedAt &&
          attempt.socialVerifiedAt &&
          attempt.socialVerificationId === socialVerificationId,
        buildAccountLinkExpiredError()
      );

      const record = await buildVerificationRecordByIdAndType({
        type: VerificationType.Social,
        id: socialVerificationId,
        queries,
        libraries,
      });
      const { socialIdentity } = await record.toUserProfile();
      const user = await users.findUserById(userId);

      // The write decides about all of this again, except for the words of a refusal
      assertThat(user.primaryEmail === attempt.email, buildAccountLinkExpiredError());
      assertThat(!user.identities[target], buildProviderAlreadyLinkedError(target));
      assertThat(
        !(await users.hasUserWithIdentity(target, socialIdentity.userInfo.id, userId)),
        buildAccountLinkRefusedError(target)
      );

      const updatedUser = await accountLinkAttempts.commit({
        ...owner,
        id: attempt.id,
        socialVerificationId,
        readIdentity,
      });

      ctx.appendDataHookContext('User.Data.Updated', { user: updatedUser });

      // As upstream: the tokens of the provider are an extra, the link does not depend on them
      const tokenSetSecret = await trySafe(record.getTokenSetSecret());

      if (tokenSetSecret) {
        await trySafe(
          libraries.socials.upsertSocialTokenSetSecret(userId, tokenSetSecret),
          (error) => {
            void appInsights.trackException(error, buildAppInsightsTelemetry(ctx));
          }
        );
      }

      await accountLinkAttempts.cleanUp();

      ctx.status = 204;
    }
  );
}
/* eslint-enable max-lines */
