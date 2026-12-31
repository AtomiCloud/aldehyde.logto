# Sourced by ../connect-google.sh: one line per rule, `plant <what> <file> <sed script> <test>`. The scripts change the
# built code only. A rule that a second one also holds is not listed: its test would stay green.
queries="build/queries/account-link-attempts.js"
of_commit='/commit = async/,/for update/'

launches="build/queries/account-link-launches.js"
gates="build/queries/account-link-gates.js"
redeem='/redeem = async/,/findIdByGrant/'
of_grant='/findIdByGrant = async/,$'

plant "the lock of the user's row" "${launches}" '/const lockAccountLinkUser/,/`\)/ s/for update//' "${database_test}"
plant "the time of now, not of the start of the transaction" "${queries}" \
  's/clock_timestamp\(\) - \$\{lifetime\}/now() - ${lifetime}/' "${database_test}"
plant "10 minutes at the write" "${queries}" "${of_commit} s/and \\$\{isOpen\}//" "${database_test}"
plant "the same target" "${queries}" "${of_commit} s/and \\$\{fields.target\} = .*//" "${database_test}"
plant "the present email is the one that got the code" "${queries}" "${of_commit} s/and \\$\{fields.email\} = .*//" "${database_test}"
plant "the social proof of this attempt" "${queries}" "${of_commit} s/and \\$\{fields.socialVerificationId\} = .*//" "${database_test}"
plant "a checked code" "${queries}" "${of_commit} s/and \\$\{fields.codeVerifiedAt\} is not null//" "${database_test}"
plant "a checked social proof" "${queries}" "${of_commit} s/and \\$\{fields.socialVerifiedAt\} is not null//" "${database_test}"
plant "a new attempt ends the old" "${queries}" '/start = async/,/deleteRecords/ s/set \$\{fields.email\} = null/set ${fields.target} = ${target}/' "${database_test}"
plant "no link of the provider yet" "${queries}" 's/!user\.identities\[target\]/true/' "${database_test}"
plant "one mailbox at the write" "${queries}" 's/isOneMailbox\(user\.primaryEmail\)/true/' "${database_test}"
plant "never the test account" "${queries}" 's/user\.customData\.testAccount !== true/true/' "${database_test}"
plant "a start only with the present email" "${queries}" 's/user\.primaryEmail === email/true/' "${database_test}"
plant "the code before the provider" "${queries}" \
  "/startSocial = async/,/for update/ s/and \\$\{fields.codeVerifiedAt\} is not null//" "${database_test}"
plant "one answer of the provider per start" "${queries}" \
  "/setSocialVerified = async/,/isOpen/ s/and \\$\{fields.socialVerifiedAt\} is null//" "${database_test}"
for step in startSocial setCodeVerified setSocialVerified; do
  plant "the user's row first in ${step}" "${queries}" "/${step} = async/,/sql/ s/await lockAccountLinkUser\(transaction, userId\);//" "${database_test}"
done
plant "cleaning up waits for no proof" "${queries}" 's/skipLocked: true/skipLocked: false/' "${database_test}"
plant "cleaning up waits for nobody" "${queries}" 's/for update skip locked/for update/' "${database_test}"
plant "the attempt belongs to the grant of the request" "${queries}" "${of_commit} s/and \\$\{fields.launchId\} = .*//" "${database_test}"
plant "a link that nobody acknowledged stays" "${queries}" 's/\$\{fields\.committedAt\} is null and \$\{fields\.createdAt\} </${fields.createdAt} </' "${database_test}"
plant "an acknowledged link stays for 30 days" "${queries}" "s/interval '30 days'/interval '1 day'/" "${database_test}"

plant "a living grant for every step that writes" "${queries}" 's/assertThat\(await lockLivingGrant/void (await lockLivingGrant/' "${launch_test}"
plant "the grant is looked at behind its lock" "${launches}" '/const lockLivingGrant/,/transaction\.exists/ s/for update//' "${launch_test}"
plant "the grant ends with the link" "${queries}" '/await endGrant/d' "${launch_test}"
plant "the gate is open at the write" "${queries}" 's/assertThat\(await isAccountLinkGateOpen/void (await isAccountLinkGateOpen/' "${launch_test}"
plant "the gate is locked by the write" "${gates}" 's/for share//' "${launch_test}"
plant "the events are only links that were written" "${queries}" '/findEvents = async/,/order by/ s/\$\{fields\.committedAt\} is not null/true/' "${launch_test}"
plant "an acknowledged event is gone" "${queries}" '/findEvents = async/,/order by/ s/and \$\{fields\.acknowledgedAt\} is null//' "${launch_test}"
plant "microseconds in the time of an event" "${queries}" 's/SS\.US"Z"/SS.MS"000Z"/' "${launch_test}"
plant "a second order for the same time" "${queries}" 's/\(\$\{fields\.committedAt\}, \$\{fields\.id\}\) > \((.*)::timestamptz, .*\)`/${fields.committedAt} > \1::timestamptz`/' "${launch_test}"
plant "only a link is acknowledged" "${queries}" '/acknowledge = async/,/rowCount === 1/ s/and \$\{fields\.committedAt\} is not null//' "${launch_test}"
plant "the first acknowledgement counts" "${queries}" 's/coalesce\(\$\{fields\.acknowledgedAt\}, clock_timestamp\(\)\)/clock_timestamp()/' "${launch_test}"

plant "no secret in the database" "${launches}" "s/createHash\('sha256'\)\.update\(secret\)\.digest\('hex'\)/secret/" "${launch_test}"
plant "a value once" "${launches}" "${redeem} s/and \\$\{fields\.redeemedAt\} is null//" "${launch_test}"
plant "a value for 2 minutes" "${launches}" "s/interval '2 minutes'/interval '3 minutes'/" "${launch_test}"
plant "a grant for 10 minutes" "${launches}" "s/interval '10 minutes'/interval '11 minutes'/" "${launch_test}"
plant "the target of the value" "${launches}" "${redeem} s/ and \\$\{fields\.target\} = \\$\{target\}//" "${launch_test}"
plant "the value is looked at behind its lock" "${launches}" "${redeem} s/for update//" "${launch_test}"
plant "only the user who was handed over" "${launches}" 's/found\.userId !== userId/false/' "${launch_test}"
plant "another user uses the value up" "${launches}" '/found\.userId !== userId/,/other_user/ s/set \$\{fields\.redeemedAt\} = clock_timestamp\(\)/set ${fields.redeemedAt} = null/' "${launch_test}"
plant "no word about another user while the gate is closed" "${launches}" "s/!\(await isAccountLinkGateOpen\(transaction\)\)/found.userId === userId \&\& &/" "${launch_test}"
plant "a new value ends the grants of the session" "${launches}" "${redeem} s/where \\$\{fields\.sessionUid\} = \\$\{sessionUid\} and/where false and/" "${launch_test}"
plant "only the grants of this session" "${launches}" "${redeem} s/where \\$\{fields\.sessionUid\} = \\$\{sessionUid\} and/where/" "${launch_test}"
plant "the grant of this user" "${launches}" "${of_grant} s/and \\$\{fields\.userId\} = \\$\{userId\}//" "${launch_test}"
plant "the grant of this session" "${launches}" "${of_grant} s/and \\$\{fields\.sessionUid\} = \\$\{sessionUid\}//" "${launch_test}"
plant "a grant that ended" "${launches}" "${of_grant} s/and \\$\{fields\.endedAt\} is null//" "${launch_test}"

plant "10 minutes from the start of the round" "${gates}" 's/\$\{fields\.roundStartedAt\} \+ interval/clock_timestamp() + interval/' "${launch_test}"
plant "only the last round opens" "${gates}" 's/where \$\{fields\.lastRound\} = \$\{round\}/where true/' "${launch_test}"
plant "a close uses up every number" "${gates}" 's/set \$\{fields\.closedRound\} = \$\{fields\.lastRound\}, /set /' "${launch_test}"
plant "a round that took too long" "${gates}" 's/and \$\{deadline\} > clock_timestamp\(\)//' "${launch_test}"
plant "a new round leaves the gate as it is" "${gates}" 's/(\+ 1,)$/\1 ${fields.openUntil} = null,/' "${launch_test}"
plant "a sign-in links only the email of the user" "build/queries/user.js" 's/target === accountLinkTarget/false/' "${database_test}"

routes="build/routes/account-link/index.js"
routes_test="build/routes/account-link/index.test.js"
send_code='/\/verification-code`/,/^    \}\);/'
verify_code='/\/verification-code\/verify`/,/^    \}\);/'
start_social='/\/social`/,/^    \}\);/'
verify_social='/\/social\/verify`/,/^    \}\);/'
link='/\/identities`/,/^    \}\);/'
allowed="build/middleware/koa-account-link-only.js"
management="build/routes/account-link-management.js"
management_test="build/routes/account-link-management.test.js"

plant "the list" "${allowed}" 's/isLaunch \|\| isGranted \|\| request === accountLinkRedeemRequest/true/' "${routes_test}"
plant "only the method in the list" "${allowed}" "s/'POST \/my-account\/identities',/'POST \/my-account\/identities', 'PUT \/my-account\/identities',/" "${routes_test}"
plant "the one application that hands over, and the page for the rest" "${allowed}" 's/clientId === \(isLaunch \? applicationId : (\w+)\)/[applicationId, \1].includes(clientId)/' "${routes_test}"
plant "no other application" "${allowed}" 's/assertThat\(clientId === /void (clientId === /' "${routes_test}"
plant "the grant" "${allowed}" 's/assertThat\(launchId, /void (launchId, /' "${routes_test}"
plant "one tenant only" "${allowed}" 's/assertThat\(isAccountLinkTenant/void (isAccountLinkTenant/' "${routes_test}"
plant "the tenant is \`default\`" build/utils/account-link-config.js 's/tenantId === defaultTenantId/true/' build/utils/account-link-config.test.js
plant "no test account in the APIs" "${allowed}" 's/customData\.testAccount !== true/true/' "${routes_test}"
plant "an application of the tenant" "${routes}" 's/await assertFirstPartyClient/void [assertFirstPartyClient] \&\& (() => 0)/' "${routes_test}"
plant "a broken value ends the grants too" "${routes}" 's/body\.success \? body\.data : noLaunch/launchGuard.parse(ctx.request.body)/' "${routes_test}"
plant "no value while the gate is closed" "${routes}" '/link-launches`/,/^    \}\);/ s/assertThat\(await accountLinkGates/void (await accountLinkGates/' "${routes_test}"
plant "no code while the gate is closed" "${routes}" "${send_code} s/assertThat\(await accountLinkGates/void (await accountLinkGates/" "${routes_test}"
plant "no cache keeps an answer" "${routes}" "/Cache-Control/d" "${routes_test}"
plant "another user is said, not hidden" "${routes}" "s/assertThat\(redeemed\.result !== 'other_user', /void (redeemed.result !== 'other_user', /" "${routes_test}"
plant "no detail of Google in the answer to the page" "${routes}" 's/Boolean\(identities\[target\]\)/identities[target]/; s/isLinked: z\.boolean\(\)/isLinked: z.any()/' "${routes_test}"
plant "a code only to the present email" "${routes}" "${send_code} s/email === user\.primaryEmail/true/" "${routes_test}"
plant "no code to more than one mailbox" "${routes}" "${send_code} s/isOneMailbox\(email\)/true/" "${routes_test}"
plant "no address that is not one mailbox for the page" "${routes}" 's/isOneMailbox\(primaryEmail\) && //' "${routes_test}"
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
plant "the words for the account of another user" "${routes}" 's/!\(await users\.hasUserWithIdentity/((x) => true)(await users.hasUserWithIdentity/' "${routes_test}"
plant "the used-up code is the one of the email" "${routes}" 's/codeProof\.data\.identifier\.value === email/true/' "${routes_test}"
plant "the APIs of upstream do not run too" "${routes}" 's/async \(ctx\) => \{$/async (ctx, next) => { queueMicrotask(() => 0); await next();/' "${routes_test}"
plant "the tenant of the events and the gate" "${management}" 's/isServed = isAccountLinkTenant\(tenantId\)/isServed = true/' "${management_test}"
plant "only the receiver writes the gate" "${management}" 's/id === accountLink\.receiverId/true/' "${management_test}"
plant "only a machine writes the gate" "${management}" "s/type === 'app'/true/" "${management_test}"
plant "nobody writes the gate without the configuration" "${management}" 's/isServed \&\& accountLink \&\& .* === accountLink\.receiverId/isServed/' "${management_test}"
plant "the permission \`all\` for the gate" "${management}" "s/'\/account-link-gate(\/rounds)?',/& koaManagementApiPermission(ManagementApiScope.UpdateUsers),/" "${management_test}"
plant "the tokens of the page tell nothing" build/oidc/init.js 's/accountLink \&\& oidc\.client\?\.clientId === accountCenterApplicationId/false/' build/oidc/init.test.js
plant "50 events at most" "${management}" 's/Math\.min\(Math\.max\(Number\(limit\), 1\), maximumLimit\)/Number(limit)/' "${management_test}"
plant "the form of the cursor" "${management}" 's/\\\.\\d\{6\}Z/.*/' "${management_test}"
plant "a round that is over: 409" "${management}" 's/assertThat\(openUntil, /void (openUntil, /' "${management_test}"
plant "closing counts always" "${management}" 's/await accountLinkGates\.close\(\)/if (body.round === undefined) await accountLinkGates.close()/' "${management_test}"
plant "no address of the page in a request" "build/middleware/koa-account-center-ssr.js" "/Referrer-Policy/d" build/middleware/koa-account-center-ssr.account-link.test.js
plant "the way out after a sign-out" build/oidc/adapter.js 's/\.\.\.conditionalArray\(accountLink\?\.returnUrl\)//' build/oidc/adapter.test.js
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
plant "the page does not know what became of a lost answer" "${page}/AccountLinkCallback.tsx" "s/const isDecision = .*;/const isDecision = true;/" "${page}"
launch=src/utils/account-link-launch.ts
plant "the value leaves the address" "${launch}" '/window\.history\.replaceState/d' "${page}"
plant "the grant of before goes" "${launch}" '/removeItem\(grantKey\)/d' "${page}"
plant "the tokens of before go" "${launch}" '/window\.localStorage\.removeItem/d' "${page}"
plant "a value once at the page" "${launch}" '/use: \(\)/,/return/ s/window\.sessionStorage\.removeItem\(launchKey\);//' "${page}"
plant "nobody is suggested" src/utils/account-center-route.ts 's/loginHint \&\& !getAccountLink\(\)/loginHint/' "${page}"
plant "nobody signs in without a hand-over" "${page}/AccountLinkMain.tsx" 's/isInAct \&\& isHandedOver\)/isInAct)/' "${page}"
plant "nobody is read without a hand-over" "${page}/AccountLinkMain.tsx" 's/isInAct \&\& isHandedOver \&\& /isInAct \&\& /' "${page}"
plant "the way out of another user" "${page}/AccountLinkMain.tsx" 's/refusal === otherUser/false/' "${page}"
plant "nobody is read after a refusal" "${page}/use-handed-over-user.ts" '/errorCode: await readCode\(error\) \}\);$/,/return;/ s/return;//' "${page}"
plant "the grant in every request" src/apis/base-ky.ts "/headers\.set\('account-link-grant'/d" 'src/(apis/base-ky|pages/AccountLink)'
popd >/dev/null
export NODE_OPTIONS="${core_options}"

# The unique index is in the database, not in the code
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
