# Sourced by ../connect-google.sh: one line per rule, `plant <what> <file> <sed script> <test>`. The scripts change the
# built code only. A rule that a second one also holds is not listed: its test would stay green.
queries="build/queries/account-link-attempts.js"
of_commit='/commit = async/,/for update/'

plant "the lock of the user's row" "${queries}" '/const lockUser/,/`\)/ s/for update//' "${database_test}"
plant "the lock in the answer to the receiver" "${queries}" \
  '/withLockedUser = async/,/return run/ s/lockUser\(transaction, userId\)/transaction.maybeOne(sql`select id from users where id = ${userId}`)/' "${database_test}"
plant "2 seconds for that lock" "${queries}" "s/lock_timeout = '2s'/lock_timeout = '5s'/" "${database_test}"
plant "the time of now, not of the start of the transaction" "${queries}" \
  's/clock_timestamp\(\) - \$\{lifetime\}/now() - ${lifetime}/' "${database_test}"
plant "10 minutes at the write" "${queries}" "${of_commit} s/and \\$\{isOpen\}//" "${database_test}"
plant "the same session" "${queries}" "${of_commit} s/and \\$\{fields.sessionUid\} = .*//" "${database_test}"
plant "the same target" "${queries}" "${of_commit} s/and \\$\{fields.target\} = .*//" "${database_test}"
plant "the present email is the one that got the code" "${queries}" "${of_commit} s/and \\$\{fields.email\} = .*//" "${database_test}"
plant "the social proof of this attempt" "${queries}" "${of_commit} s/and \\$\{fields.socialVerificationId\} = .*//" "${database_test}"
plant "a checked code" "${queries}" "${of_commit} s/and \\$\{fields.codeVerifiedAt\} is not null//" "${database_test}"
plant "a checked social proof" "${queries}" "${of_commit} s/and \\$\{fields.socialVerifiedAt\} is not null//" "${database_test}"
plant "a notice that went out" "${queries}" "${of_commit} s/and \\$\{fields.noticeAt\} is not null//" "${database_test}"
plant "a new attempt ends the old" "${queries}" '/start = async/,/deleteRecords/ s/set \$\{fields.email\} = null/set ${fields.target} = ${target}/' "${database_test}"
plant "unknown is not over" "${queries}" "s/state: 'unknown'/state: 'over'/" "${database_test}"
plant "another tenant knows no event" "${queries}" "s/isAccountLinkTenant\(this\.tenantId\)$/true/" "${database_test}"
plant "another tenant acknowledges nothing" "${queries}" "s/assertThat\(isAccountLinkTenant\(this\.tenantId\)/void (isAccountLinkTenant(this.tenantId)/" "${database_test}"
plant "only the state that it has is acknowledged" "${queries}" 's/present\.state === state/true/' "${database_test}"
plant "what the receiver may know stays" "${queries}" 's/\$\{fields.noticeAt\} is null and \$\{fields.createdAt\} </${fields.createdAt} </' "${database_test}"
plant "no link of the provider yet" "${queries}" 's/!user\.identities\[target\]/true/' "${database_test}"
plant "never the test account" "${queries}" 's/user\.customData\.testAccount !== true/true/' "${database_test}"
plant "a start only with the present email" "${queries}" 's/user\?\.primaryEmail === email/true/' "${database_test}"
plant "the code before the provider" "${queries}" \
  "/startSocial = async/,/for update/ s/and \\$\{fields.codeVerifiedAt\} is not null//" "${database_test}"
plant "one answer of the provider per start" "${queries}" \
  "/setSocialVerified = async/,/isOpen/ s/and \\$\{fields.socialVerifiedAt\} is null//" "${database_test}"
for step in startSocial setCodeVerified setSocialVerified; do
  plant "the user's row first in ${step}" "${queries}" "/${step} = async/,/sql/ s/await lockUser\(transaction, userId\);//" "${database_test}"
done
plant "cleaning up waits for no proof" "${queries}" 's/skipLocked: true/skipLocked: false/' "${database_test}"
plant "cleaning up waits for nobody" "${queries}" 's/for update skip locked/for update/' "${database_test}"
plant "a sign-in links only the email of the user" "build/queries/user.js" 's/target === accountLinkTarget/false/' "${database_test}"

routes="build/routes/account-link/index.js"
routes_test="build/routes/account-link/index.test.js"
send_code='/\/verification-code`/,/^    \}\);/'
verify_code='/\/verification-code\/verify`/,/^    \}\);/'
start_social='/\/social`/,/^    \}\);/'
verify_social='/\/social\/verify`/,/^    \}\);/'
link='/\/identities`/,/^    \}\);/'
allowed="build/middleware/koa-account-link-only.js"
notice="build/libraries/account-link-notice.js"
notice_test="build/libraries/account-link-notice.test.js"

plant "the allow-list" "${allowed}" 's/assertThat\(allowedRequests/void (allowedRequests/' "${routes_test}"
plant "one tenant only" "${allowed}" 's/assertThat\(isAccountLinkTenant/void (isAccountLinkTenant/' "${routes_test}"
plant "the tenant is \`default\`" build/utils/account-link-config.js 's/tenantId === defaultTenantId/true/' build/utils/account-link-config.test.js
plant "only the method in the list" "${allowed}" "s/'POST \/my-account\/identities',/'POST \/my-account\/identities', 'PUT \/my-account\/identities',/" "${routes_test}"
plant "no test account in the APIs" "${allowed}" 's/customData\.testAccount !== true/true/' "${routes_test}"
plant "a session" "${routes}" 's/assertThat\(sessionUid, /void (sessionUid, /' "${routes_test}"
plant "an application of the tenant" "${routes}" 's/await assertFirstPartyClient/void [assertFirstPartyClient] \&\& (() => 0)/' "${routes_test}"
plant "the scope of social accounts" "${routes}" 's/scopes\.has\(UserScope\.Identities\)/true/' "${routes_test}"
plant "a code only to the present email" "${routes}" "${send_code} s/email === user\.primaryEmail/true/" "${routes_test}"
plant "no code to a phone" "${routes}" 's/z\.literal\(SignInIdentifier\.Email\)/z.nativeEnum(SignInIdentifier)/' "${routes_test}"
plant "one template" "${routes}" 's/z\.literal\(TemplateType\.UserPermissionValidation\)/z.nativeEnum(TemplateType)/' "${routes_test}"
plant "no code when it is connected" "${routes}" "${send_code} s/!user\.identities\[target\]/true/" "${routes_test}"
plant "the code record of this attempt" "${routes}" "${verify_code} s/attempt\?\.codeVerificationId === verificationId/attempt/" "${routes_test}"
plant "a code once" "${routes}" "${verify_code} s/!attempt\.codeVerifiedAt/true/" "${routes_test}"
plant "one provider" "${routes}" 's/connector\.metadata\.target === target/true/' "${routes_test}"
plant "a social connector" "${routes}" 's/connector\.type === ConnectorType\.Social/true/' "${routes_test}"
plant "our own callback" "${routes}" 's/assertThat\(redirectUri === /void (redirectUri === /' "${routes_test}"
plant "the provider after the code" "${routes}" 's/assertThat\(attempt\?\.codeVerifiedAt, /void (attempt?.codeVerifiedAt, /' "${routes_test}"
plant "the social record of this attempt" "${routes}" "${verify_social} s/attempt\.socialVerificationId === verificationRecordId/true/" "${routes_test}"
plant "one answer per redirect" "${routes}" "${verify_social} s/!attempt\.socialVerifiedAt/true/" "${routes_test}"
plant "the state of this redirect" "${routes}" 's/connectorData\.state === state/true/' "${routes_test}"
plant "the callback of this redirect" "${routes}" 's/connectorData\.redirectUri === redirectUri/true/' "${routes_test}"
plant "no ID token" "${routes}" 's/redirectUri: z\.string\(\) \}\),/redirectUri: z.string() }).passthrough(),/' "${routes_test}"
plant "a link needs the checked code" "${routes}" "${link} s/attempt\.codeVerifiedAt \&\&/true \&\&/" "${routes_test}"
plant "a link needs the checked provider" "${routes}" "${link} s/attempt\.socialVerifiedAt \&\&/true \&\&/" "${routes_test}"
plant "a link needs the proof of this attempt" "${routes}" "${link} s/attempt\.socialVerificationId === socialVerificationId/true/" "${routes_test}"
plant "no notice after a change of the email" "${routes}" "${link} s/user\.primaryEmail === attempt\.email/true/" "${routes_test}"
plant "no notice when it is connected" "${routes}" "${link} s/!user\.identities\[target\]/true/" "${routes_test}"
plant "no notice for the account of another user" "${routes}" 's/!\(await users\.hasUserWithIdentity/((x) => true)(await users.hasUserWithIdentity/' "${routes_test}"
plant "the time of the notice is written first" "${routes}" '/accountLinkAttempts\.setNoticed/d' "${routes_test}"
plant "the notice" "${routes}" 's/await sendAccountLinkNotice\(/await (async () => 0)(/' "${routes_test}"
plant "the write waits for the yes" "${routes}" 's/await sendAccountLinkNotice\((.*)\);$/await sendAccountLinkNotice(\1).catch(() => 0);/' "${routes_test}"
plant "the used-up code is the one of the email" "${routes}" 's/codeProof\.data\.identifier\.value === email/true/' "${routes_test}"
plant "the APIs of upstream do not run too" "${routes}" 's/async \(ctx\) => \{$/async (ctx, next) => { queueMicrotask(() => 0); await next();/' "${routes_test}"
plant "a signature" "${notice}" "s/createHmac\('sha256', key\)/createHmac('sha256', 'x')/" "${notice_test}"
plant "only a real yes" "${notice}" 's/accepted: z\.literal\(true\)/accepted: z.any()/' "${notice_test}"
plant "nothing but the yes" "${notice}" 's/\)\.strict\(\)/)/' "${notice_test}"
plant "only status 200" "${notice}" 's/response\.status !== 200/!response.ok/' "${notice_test}"
plant "no redirect" "${notice}" "s/redirect: 'manual'/redirect: 'follow'/" "${notice_test}"
plant "3 seconds" "${notice}" 's/timeoutMs = 3000/timeoutMs = 4700/' "${notice_test}"
plant "no address in the log" "${notice}" 's/not accepted \(/not accepted for ${notice.email} (/' "${notice_test}"
plant "the page knows the switch" "build/middleware/koa-account-center-ssr.js" 's/!signInExperience \&\& !accountLink/!signInExperience/' build/middleware/koa-account-center-ssr.account-link.test.js

# The page, whose tests read the source and do not start with the Node options of core
core_options="${NODE_OPTIONS}"
unset NODE_OPTIONS
pushd "${root}/packages/account" >/dev/null
page="src/pages/AccountLink"
plant "nothing but the page of the act" src/App.tsx 's/return accountLink \? <AccountLinkMain .* : /return /' "${page}"
plant "no address to return to from the URL" src/utils/account-center-route.ts 's/ \|\| getAccountLink\(\)//' "${page}"
plant "only the provider of the switch" "${page}/index.tsx" 's/ \&\& connector\.target === target//' "${page}"
plant "the state of the redirect at the page" "${page}/AccountLinkCallback.tsx" "s/ \|\| flow\.state !== searchParameters\.get\('state'\)//" "${page}"
plant "an error when the user can not be read" "${page}/AccountLinkMain.tsx" 's/hasFailed = isReadFailure\(userInfoError\)/hasFailed = isRefused/' "${page}"
plant "the page does not know what became of a lost answer" "${page}/AccountLinkCallback.tsx" "s/error\.response\.status < 500 \|\| .*;/true;/" "${page}"
popd >/dev/null
export NODE_OPTIONS="${core_options}"

# The unique index is in the database, not in the code
psql_q() { docker exec "${container}" psql -qAtU postgres logto -c "$1"; }
index="$(psql_q "select indexdef from pg_indexes where indexname = 'users__identities_google_user_id'")"
# plant_index <what> <the index instead, or nothing>
plant_index() {
  psql_q 'drop index users__identities_google_user_id'
  if [[ -n "$2" ]]; then psql_q "$2"; fi
  if pnpm exec jest --runInBand --forceExit "${database_test}" >"${work}/planted" 2>&1; then echo "FAIL: green without: $1"; exit 1; fi
  grep -E '^Tests: +[0-9]+ failed.* passed' "${work}/planted" || { cat "${work}/planted"; echo "FAIL: broken without: $1"; exit 1; }
  echo "red without: $1"
  psql_q "delete from users where id like 'link-%'"
  psql_q 'drop index if exists users__identities_google_user_id'
  psql_q "${index}"
  planted=$((planted + 1))
}
unique='create unique index users__identities_google_user_id on users'
id="identities->'google'->>'userId'"
plant_index "the unique index over Google's subject" ""
plant_index "a backslash is a backslash" "${unique} (tenant_id, sha256(decode(${id}, 'escape'))) where ${id} is not null"
plant_index "the ID as it is, in its own case" "${unique} (tenant_id, sha256(decode(replace(lower(${id}), '\', '\\\\'), 'escape'))) where ${id} is not null"
plant_index "one user per tenant, not of the instance" "${unique} (sha256(decode(replace(${id}, '\', '\\\\'), 'escape'))) where ${id} is not null"
