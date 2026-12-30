# Sourced by index-build.sh: one line per rule of the build, `plant <what> <sed script> <scenario> <what it must say>`.
# The scripts change the built script only.
told_after_a_race() { : >"${work}/all-output"; pair_comes_after_the_count; nothing_told; }

plant "a count before the build" 's/shared > 0/false/' pair_is_there 'does not say: 1 Google account(s)'
plant "our own words only" 's/throw new Error\(/throw error ?? new Error(/' pair_comes_after_the_count 'the words of the database are in the output'
plant "no error of the database behind ours" 's/(deploy again, or drop it\.`)\)/\1, { cause: error })/' pair_comes_after_the_count 'the words of the database are in the output'
plant "the code of the database" 's/readSqlState\(error\.originalError\)/"unknown"/' pair_comes_after_the_count 'does not say: SQLSTATE 23505'
plant "nothing unfinished stays after a failure" 's/ && !left\.good/ \&\& false/' pair_comes_after_the_count 'an index was left'
plant "the word that something unfinished may be there" 's/return false;/return true;/' build_and_cleaning_are_ended 'does not say: The index'
plant "nothing unfinished stays before a build" 's/if \(present\) \{/if (false) {/' program_is_killed 'the next deploy fails'
for flag in indisvalid indisready indislive; do
  plant "a good index is ${flag}" "s/ and ${flag}//" index_is_not_ready 'the index is not good'
done
plant "an index of ours, not only of our name" 's/present\.definition !== definition/false/' index_is_another 'the deploy ends well'
plant "a look at what was made" 's/!made\?\.good \|\| made\.definition !== definition/false/' another_is_made 'the deploy ends well'
plant "the digest, not the ID" "s/sha256\\(decode\\(replace\\(identities->'google'->>'userId', .*'escape'\\)\\)/(identities->'google'->>'userId')/" \
  told_after_a_race 'the Google id is in the log of Postgres'
