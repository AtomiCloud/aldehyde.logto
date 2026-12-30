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
plant "only the state that it has is acknowledged" "${queries}" 's/present\.state === state/true/' "${database_test}"
plant "what the receiver may know stays" "${queries}" 's/\$\{fields.noticeAt\} is null and \$\{fields.createdAt\} </${fields.createdAt} </' "${database_test}"
plant "no link of the provider yet" "${queries}" 's/!user\.identities\[target\]/true/' "${database_test}"
plant "never the test account" "${queries}" 's/user\.customData\.testAccount !== true/true/' "${database_test}"
plant "a start only with the present email" "${queries}" 's/user\?\.primaryEmail === email/true/' "${database_test}"
plant "the code before the provider" "${queries}" \
  "/startSocial = async/,/for update/ s/and \\$\{fields.codeVerifiedAt\} is not null//" "${database_test}"
plant "one answer of the provider per start" "${queries}" \
  "/setSocialVerified = async/,/isOpen/ s/and \\$\{fields.socialVerifiedAt\} is null//" "${database_test}"
plant "cleaning up waits for nobody" "${queries}" 's/for update skip locked/for update/' "${database_test}"
plant "a sign-in links only the email of the user" "build/queries/user.js" 's/target === accountLinkTarget/false/' "${database_test}"

# The unique index is in the database, not in the code
psql_q() { docker exec "${container}" psql -qAtU postgres logto -c "$1"; }
index="$(psql_q "select indexdef from pg_indexes where indexname = 'users__identities_google_user_id'")"
psql_q 'drop index users__identities_google_user_id'
if pnpm exec jest --runInBand --forceExit "${database_test}" >"${work}/planted" 2>&1; then echo "FAIL: green without the unique index"; exit 1; fi
grep -E '^Tests: +[0-9]+ failed.* passed' "${work}/planted" || { cat "${work}/planted"; echo "FAIL: broken without the unique index"; exit 1; }
echo "red without: the unique index over Google's subject"
psql_q "delete from users where id like 'link-%'"
psql_q "${index}"
planted=$((planted + 1))
