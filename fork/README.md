# aldehyde.logto — AtomiCloud fork of Logto OSS

> Independent fork; not affiliated with or endorsed by Silverhand Inc. / Logto.

This repository is a **pinned, CI-tested fork** of upstream
[logto-io/logto](https://github.com/logto-io/logto) carrying exactly **eight
functional patches** on top of a tracked upstream tag. Everything else in the tree
is upstream, unmodified, so an upstream merge stays cheap.

## Functional patch 8: connect Google, and nothing else, in the account center

With `ACCOUNT_LINK_ONLY=google` the account center does one thing: a user connects a Google account,
also one with another address. The application hands its user over, a code goes to the present email
of the account, then the user goes to Google. Without the variable nothing changes.

Only the tenant `default` can connect an account. The user APIs of every other tenant answer 403 to
everything while the variable is set, and the rule for a sign-in below holds there too.

The address must be exactly one mailbox, written as itself: no list, name, group, comment or quoted
form (`one-mailbox.ts`). Any other gets no code, and the write refuses it again. The receiver of the
events has the same rule with the same examples in its tests.

| Variable | |
|---|---|
| `ACCOUNT_LINK_ONLY` | `google`, or empty |
| `ACCOUNT_LINK_APPLICATION_ID` | the one application that hands a user over |
| `ACCOUNT_LINK_RECEIVER_ID` | the one machine application that stores the links and opens the gate |
| `ACCOUNT_LINK_RETURN_URL` | where the page goes at the end, and after a sign-out, https |

A wrong or missing value stops the start.

- **Allow-list**: every user API that is not one of the steps answers 403, also one that a later
  version adds ([`koa-account-link-only.ts`](../packages/core/src/middleware/koa-account-link-only.ts)).
- **The hand-over**: the application calls `POST /api/my-account/link-launches` with `{"purpose":"google"}`
  and the token of its own session, and sends the browser to `/account/social/google#launch=<value>`. The
  value is good once and for 2 minutes. The page takes it out of its address and hands it in for a grant,
  which every other request carries for 10 minutes: of this user, in this session. Every try to hand
  a value in ends the grants that the session had before, also a try that is refused. The tokens and
  the user info of the page hold the ID of the user and nothing else, whatever it asks for. So the page shows and
  changes only the account of the application, whoever is signed in here, and its own tokens and every
  refusal tell nothing of an account
  ([`account-link-launches.ts`](../packages/core/src/queries/account-link-launches.ts)).
- **One attempt, one row**: the code, the answer of Google and the link belong to one attempt of one
  user in one session, for 10 minutes. The link is written in one transaction under the lock of the
  user's row ([`account-link-attempts.ts`](../packages/core/src/queries/account-link-attempts.ts)).
- **The gate**: a link can only be written while it is open. The one who stores the links
  opens it: `POST /api/account-link-gate/rounds` gives the number of a round, then it reads and settles all
  events, then `PUT /api/account-link-gate {"open":true,"round":n}` opens until 10 minutes after the START
  of that round. A later round, a close or 10 minutes make a number worthless (409). `{"open":false}`
  closes at once and counts always. So links stop by themselves when nobody stores them. Only the
  machine application `ACCOUNT_LINK_RECEIVER_ID` can write the gate, with the permission `all`
  ([`account-link-gates.ts`](../packages/core/src/queries/account-link-gates.ts)).
- **The events**: `GET /api/account-link-events?after=<committedAt>,<eventId>&limit=` has the links that were
  written, oldest first, with the address that got the code. `POST …/:eventId/acknowledgement` removes the
  address now and the row 30 days later; without it the row stays. These two routes are there without the
  variable too, and only for the tenant `default`. The service calls nobody. A link that is not
  acknowledged stops the database change of this version, both ways.
- **The words** are in the language of `ui_locales`, also after the page's own sign-in, and the page
  picks them by the code of an error: the server knows no language that only has custom phrases.
- **A sign-in** adds Google to an existing account only when the address that Google checked is the
  email of the account.
- **One Google account opens one user**: a unique index, which stands without the variable too. Its
  alteration stops with a count when two users share a Google account already. The index has the
  SHA-256 of Google's ID, because Postgres writes the key of a refused row into its log.
- Tests: core and account unit tests; `fork/harness/connect-google.sh` with a real Postgres;
  `fork/harness/connect-google/prove-in-browser.sh` with a real browser and stand-ins.

## Functional patch 7: the first linked social account stays

An account keeps the login of a provider (say Google) that was linked to it first. Another account of
the same provider with the same verified email is answered with 422
`user.social_provider_already_linked`, and nothing of that sign-in is written.

- The rule is checked where the link is written, under the lock of the user's row, in the experience
  and the interaction API alike: [`queries/user.ts`](../packages/core/src/queries/user.ts),
  `updateUserWithNewSocialIdentity`.
- The words name the provider and the way that works (English and Simplified Chinese).
- A first link, the linked account itself and the email code work as before. The Account API
  (`PUT /my-account/identities`) and the Management API replace a link on purpose and are unchanged.
- Tests: core unit tests; `fork/harness/one-identity.sh` with a real Postgres;
  `fork/harness/account-linking/prove.sh` with a real browser and a stand-in for Google.

## Functional patch 6: Google connector accepts a list of client IDs

One Logto can accept Google ID tokens from several OAuth clients, for example the web client and
an iOS client whose native Google Sign-In tokens carry the iOS client ID as `aud`.

- Code: [`packages/connectors/connector-google/src`](../packages/connectors/connector-google/src).
  The config gains an optional `clientIds` (a JSON array of strings), shown in the Admin Console
  as "Additional client IDs". The console saves an unset JSON field as `{}`, which means no extra
  IDs. The connector now validates its config with a local guard that extends
  `GoogleConnector.configGuard` from connector-kit; connector-kit itself is unchanged.
- The ID-token (`credential`) audience check passes when `aud` is `clientId` or any entry in
  `clientIds`. The signature and issuer checks, the authorization URI, the code exchange and
  refresh (all still `clientId` and `clientSecret`) are unchanged. With `clientIds` empty or unset,
  the check is exactly upstream's.
- Tests: `packages/connectors/connector-google/src/index.test.ts` signs real ID tokens and verifies
  them with jose: `aud` = `clientId` passes, `aud` in `clientIds` passes, an unlisted `aud` fails,
  a wrong signature fails, and empty, unset or `{}` `clientIds` behave as before.

## Functional patch 5: Apple connector accepts a list of app IDs

One Logto can accept Apple ID tokens from several apps (bundle IDs and Services IDs), for
example one shared DurianCloud Logto behind many native apps.

- Code: [`packages/connectors/connector-apple/src`](../packages/connectors/connector-apple/src).
  The config gains an optional `clientIds` (a JSON array of strings), shown in the Admin Console
  as "Additional app IDs". The console saves an unset JSON field as `{}`, which means no extra IDs.
- The ID-token audience check passes when `aud` is `clientId` or any entry in `clientIds`. The
  signature, issuer and nonce checks, the email taken only from the signed token, and the
  authorization URI (still `clientId`) are unchanged. With `clientIds` empty or unset, the check is
  exactly upstream's.
- Configuration decides which apps are allowed. There is no "Logto app → allowed bundle IDs"
  mapping yet.
- Tests: `packages/connectors/connector-apple/src/index.test.ts` signs real ID tokens and verifies
  them with jose: `aud` = `clientId` passes, `aud` in `clientIds` passes, an unlisted `aud` fails,
  and empty, unset or `{}` `clientIds` behave as before.

## Functional patch 3: per-product loaders and busy buttons

Three settings control the loaders and busy buttons on the sign-in and account pages, per
deployment. They change art, sizes and colours only.

- `ATOMI_EXPERIENCE_BRAND` picks a product's look (a preset of the two settings below).
- `ATOMI_EXPERIENCE_LOADERS` (optional, JSON) overrides the preset per loader type and per key.

| brand value | look |
| --- | --- |
| unset or empty | upstream Logto: its spinner, ring and button titles |
| `snatcherseal` | the seal loader and Shimmer busy buttons, described below |
| `lazytax` | Wisp as the page and section loader, the butterfly in controls, Shimmer in sky colours |
| anything else | upstream Logto, plus one warning per tenant start |

### Loader types, animations and sizes

| type | where it is drawn |
| --- | --- |
| `page` | the full-page overlay (`LoadingLayer`, `LoadingIconWithContainer`) |
| `section` | `LoadingStatus size="section"` outside the overlay |
| `button` | inside controls: busy social, passkey and avatar controls (`RotatingRingIcon`) and inline `LoadingStatus` |

Each type has an `animation` (`upstream`, `seal`, `wisp` or `butterfly`) and a `size`
(whole pixels, 12 to 240; the drawing's diameter). The presets, from `loaderPresets` in
`packages/schemas/src/types/ssr.ts`:

| preset | page | section | button |
| --- | --- | --- | --- |
| unset (upstream) | upstream 32 | upstream 32 | upstream 32 |
| `snatcherseal` | seal 48 | seal 48 | seal 24 |
| `lazytax` | wisp 96 | wisp 64 | butterfly 24 |

The upstream and `snatcherseal` rows are today's pixels exactly. A page loader sits in a round tile
that follows its size (the upstream tile is `size + 28` px, the seal and butterfly tile
`size + 32` px); Wisp is a round badge of their own, so it has no extra tile.
The ring spot of social, passkey and avatar controls keeps its 21x20 shape: at the preset size the
drawing is 21x20, at other sizes it scales in proportion (the slot is 24px for `seal`, `wisp` and
`butterfly`, and 32px for `upstream`).

`ATOMI_EXPERIENCE_LOADERS` is a JSON object keyed by type, for example
`{"page":{"size":120},"button":{"animation":"seal","size":20}}`. It works with no brand set (on
top of the upstream look). Keys you leave out keep the preset's value, so set `animation` and
`size` together when you change the animation. Anything invalid (bad JSON, an unknown type, key or
animation, a size that is not a whole number from 12 to 240) is skipped with **one** warning in the
log per tenant start; that piece keeps the preset and sign-in carries on.
Core checks it in [`utils/experience-loaders.ts`](../packages/core/src/utils/experience-loaders.ts);
only the checked animation names and integers reach the page, as `loaders` in the SSR data (never
the raw text).

### One Logto, many apps: the look per app

One Logto can serve several apps, so the look can also be chosen per Logto application, still at
deploy time. `ATOMI_EXPERIENCE_APPS` (optional, JSON) maps an application id to a brand and loaders:

```json
{"<application id>": {"brand": "lazytax", "loaders": {"page": {"size": 120}}}}
```

- **Which app:** the sign-in page reads the id the same way it already does, from `appId` in the
  sign-in flow cookie (`koa-experience-ssr.ts`). An unmapped app, or no app id, gets the deployment
  default (`ATOMI_EXPERIENCE_BRAND` and `ATOMI_EXPERIENCE_LOADERS`).
- **The account page** has no app id it can trust, so it always uses the deployment default.
- **An app with a `brand`** stands alone: that brand's preset plus the app's own `loaders`. An empty
  `""` brand means the upstream look for that app. **An app with only `loaders`** keeps the
  deployment's brand and loader overrides, with its own on top.
- **Bad values never break sign-in.** Bad JSON ignores the whole map; an unknown brand gives that app
  the upstream look; bad loader pieces keep the preset. Each case logs one warning per tenant start
  (one for the whole variable) and every other app is unaffected.
- Core checks and resolves it once at start in
  [`utils/experience-apps.ts`](../packages/core/src/utils/experience-apps.ts); only checked brand names
  and loader values reach the page, as `brand` and `loaders`.

### The loading screen an app sets for itself (Logto application `custom_data`)

The look of one app can be set at run time, by the app's own record in Logto: nothing in the
deployment, no restart, no new table or column and no migration (an upstream version still comes in
as a plain `git merge`). The setting is one key, `loadingScreen`, inside the application's existing
`custom_data`:

```json
{
  "loadingScreen": {
    "brand": "lazytax",
    "page": { "animation": "wisp", "size": 96 },
    "section": { "size": 64 },
    "button": {
      "animation": "butterfly",
      "size": 24,
      "image": { "src": "https://cdn.example.com/spin.webp", "still": "https://cdn.example.com/spin.png" }
    }
  }
}
```

Every piece is optional.

| key | value | meaning |
| --- | --- | --- |
| `brand` | `"snatcherseal"`, `"lazytax"` or `""` | with a brand the app stands alone: that brand's preset plus its own pieces. `""` is upstream Logto's look. Leave it out and the app keeps the look it would have had (its `ATOMI_EXPERIENCE_APPS` entry, else the deployment default) and changes only its own pieces |
| `page`, `section`, `button` | object | where the loader is drawn (same types as `ATOMI_EXPERIENCE_LOADERS`) |
| `<type>.animation` | `upstream`, `seal`, `wisp`, `butterfly` | the drawing |
| `<type>.size` | whole number, 12 to 240 | the drawing's diameter in pixels |
| `<type>.image.src` | `https` URL | the app's own picture (animated WebP, GIF, SVG or PNG), drawn instead of the animation |
| `<type>.image.still` | `https` URL, optional | a still of the same picture for visitors who ask for reduced motion (without one, the picture itself is used) |

**Precedence, per type and per key:** the app's `loadingScreen` > its `ATOMI_EXPERIENCE_APPS` entry >
the deployment default (`ATOMI_EXPERIENCE_BRAND` and `ATOMI_EXPERIENCE_LOADERS`) > upstream Logto's
look. The environment variables stay as the fallback only: a deployment that sets nothing in
`custom_data` (SnatcherSeal's) behaves exactly as before. The picture, when set, is drawn in place of
the animation; the animation stays underneath as its fallback drawing.

**The exact API call** (Management API, same token as any other call; for the default tenant an M2M
token for `https://default.logto.app/api`, scope `all`):

```bash
curl -X PATCH "$ENDPOINT/api/applications/$APP_ID/custom-data" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"loadingScreen":{"brand":"lazytax","page":{"size":120}}}'
```

- **PATCH merges one level deep** (`custom_data = custom_data || body`, Postgres `jsonb`): the other
  top-level keys in `custom_data`, such as the operator's ledger `cloud.atomi/last-applied`, are
  kept. The value of a key you send **replaces** the old value of that key whole, so always send the
  complete `loadingScreen`. The response is the full merged `custom_data`.
- **Reset:** `-d '{"loadingScreen":null}'`. A PATCH cannot delete a key, so `null` stays stored; it
  means "not set" and is read silently.
- **Do not use `PATCH /api/applications/{id}` with `customData` for this:** that route **replaces**
  the whole `custom_data` (upstream behaviour; the Console's Settings "Custom data" box uses it). Use the
  `/custom-data` route above, which merges. A merge is one atomic statement, so two clients that patch
  different keys at the same time never lose each other's keys.
- **Never send the rest of `custom_data` back.** Send only `loadingScreen`.

**What core does with it:**

- **Where it is read:** the sign-in page reads the app id from the sign-in flow cookie (the id the page
  already carries; see "Which app id" below) and runs one primary-key lookup of that one key,
  `select custom_data -> 'loadingScreen' from applications where id = $1`
  ([`queries/loading-screen.ts`](../packages/core/src/queries/loading-screen.ts)), in parallel with the
  queries the page already runs. **Chosen: no cache.** The lookup is one row by primary key and adds
  no step to the page, and a change shows on the very next page load with no restart; a cache would
  only add a delay. The page's existing app query (`application_sign_in_experiences`) does not carry
  `custom_data` and only has rows for apps with a sign-in experience, so it was not reused (and
  changing it would mean editing upstream code).
- **Never slows or blocks sign-in.** The lookup has a **150 ms deadline**, counted from when it
  starts and in parallel with the page's own queries, so it can only add time if it is the slowest of
  them, and at most 150 ms. Why 150 ms: a primary-key read of one key takes a few milliseconds even on a
  remote database, so 150 ms is generous for a healthy database and still short enough that the page
  appears before a visitor notices. Past the deadline, or on an error, the page is served at once with
  the default look and the late answer is dropped. A slow lookup cannot be cancelled from core, so it
  keeps its connection until the database answers; to keep a slow database from handing the pool to
  these lookups, **at most 8 lookups are ever in flight at once** (a strict bound, of a pool of 20
  connections by default), and **once 4 lookups have timed out and still wait, new ones are skipped**
  until some answer (a threshold checked when a lookup starts, not a strict count of late ones: lookups
  that were already running may time out after it). Skipped pages get the default look.
  A healthy database never reaches either (a healthy lookup lasts a few milliseconds).
  Skipping and timing out log one line a minute at most (`could not read the loading screen of an application (...)`).
- **Which app id:** the id comes from the `_logto` cookie that core wrote itself from the real
  authorization request (`client_id`) when the sign-in started. The id of the real sign-in interaction
  is not read instead: it lives in the OIDC provider's interaction record (one more database read) and
  in the `_interaction` cookie, whose format is a Logto patch inside the OIDC library, so using it
  would add a second lookup or tie this patch to that format. The cookie can be edited by the visitor,
  but all it can do is select a look an admin has already set for some app of the same tenant (the
  lookup stays inside the tenant), and show it to that visitor only. Revisit this if a look ever
  holds anything that is not meant for visitors.
- **Unknown, missing or forged app ids** get the default: the lookup finds no row and the look is the
  `ATOMI_EXPERIENCE_APPS` entry or the deployment default. The cookie only picks which look to draw.
  **Nothing else from `custom_data` leaves the database or reaches the page**: the query selects only
  this key, and only the checked brand, animations, sizes and picture URLs are copied into the SSR
  data (as `brand` and `loaders`); unknown keys and values are dropped.
- **Bad values never break sign-in.** A bad piece is skipped and the next layer supplies it (a bad
  brand is ignored; a bad size or animation keeps the layer below's; a bad picture URL means no
  picture, a bad `still` means no still); a failed lookup gives the default. Each app's problems are
  logged as **one** warning (`[loading-screen] ...`) until they change or are fixed, never one per
  page load; a failing database logs at most once a minute. Quoted values are cut to 40 characters.
- **The picture:**
  - **Who sets it:** picture addresses are set by admins of the tenant, who can already add custom
    CSS and custom content to the same pages, so there is no filter for private or internal addresses
    (core never fetches the picture; the visitor's browser does). The `<img>` is drawn with
    `referrerpolicy="no-referrer"`, so the visitor's page address is not sent to the picture's host.
  - The URL is checked in [`schemas/src/types/loading-screen.ts`](../packages/schemas/src/types/loading-screen.ts)
    (the Admin Console uses the same check): absolute `https://` only, a dotted domain name (no IP
    address, no `localhost`), an optional port (the default `:443` is accepted and dropped), no username or password, no `#fragment`, at most 2048
    characters, and only plain URL characters (no quotes, angle brackets, backslashes, spaces, braces or
    control characters). It is sent to the page in its canonical form. Core never fetches it, so it
    cannot check the file type: a wrong file simply fails to load.
  - It is drawn only through an `<img>` (with `alt=""`, `referrerpolicy="no-referrer"`), so an SVG
    cannot run scripts. The URL is never put in CSS, a style attribute or HTML, only in the JSON of the
    SSR data, which already escapes `<`, `>` and `&`.
  - **Security headers:** the sign-in page sends `img-src 'self' data: https: blob:`, which allows any
    `https:` picture. Core also reads the page's own `Content-Security-Policy` header at render time
    and drops a picture the policy would block (logged once), so a blocked picture draws the animation
    instead of an empty box. That check is a small CSP reader, not a full engine: it ignores path
    restrictions and `'self'`, so the browser has the last word, and a picture it refuses falls back
    to the animation like any picture that fails to load.
  - **A slow picture never leaves a blank box:** the animation underneath is drawn in the box at
    once, the picture loads invisibly on top of it, and when it has loaded it takes the box (the
    result is remembered for the page). If it fails to load (or a still fails), the animation stays,
    and the failure is remembered so a busy button does not ask for a broken file again and again.
    The box has the loader's size from the first paint in all three states, so nothing shifts.
  - A page loader with a picture keeps the footprint of the animation's tile, and draws no tile once
    the picture is on screen; the picture's own shape shows.
- **The account page** (`koa-account-center-ssr.ts`) has no app id it can trust (it is a different
  app and sets no sign-in flow cookie), so it keeps the deployment default and never reads an app's
  setting. A picture or look set on an app shows on that app's sign-in pages only.

**The Admin Console:** the application's **Settings** tab has a "Loading screen" section (animation
per type, size, own picture URL and still, a live preview, Save, Discard and Reset). It has its own Save
button and sends only the `loadingScreen` key, through the merge route, so it never touches the rest of
`custom_data`. Saving it from the form rewrites that key from what the form shows (keys the form does
not know are not kept). The preview shows what visitors really get: with a brand chosen it draws that
brand's preset plus the app's pieces; with no brand, a piece that is not set here is shown as "Set by the
deployment" (the console cannot see the deployment's settings), never as upstream's look. It follows
reduced motion (stills, no spinning) and the brand name is read as core reads it (trimmed, any case).

**Two sessions on one app never lose data.** The Settings form saves `customData` by replacing it
(upstream), so the Console now sends it **only when the person edited that box**; every other Settings
save leaves `custom_data` alone. When the box was edited, Save calls the new
`PUT /api/applications/:id/custom-data` with `{"expected": <what the page last knew>, "customData":
<the edited text>}`. The database applies it in **one statement** (`update ... where id = ... and
custom_data = expected`, `jsonb` equality, key order ignored), so of two requests that overlap
exactly, one wins and the other gets **409** and changes nothing: the Console says so and asks the
person to reload and edit again. There is no window between a read and the replace. The ordinary
settings are saved first and the custom data edit after them: a refused ordinary setting saves nothing
at all; if the custom data is then refused (409), the ordinary settings are already saved and the
message says so. The Loading screen
section saves through the merge route (`PATCH .../custom-data`, one atomic `||`), so it never
overwrites another key either, and moves the page's expectation by its own key only (as stored: a
reset stores `null`, and the expectation keeps that `null`). SAML apps use a different details page that has
no Loading screen section; their sign-in pages use the default look (the setting itself still works by
API if someone writes it). Its text
is plain English in the new files, not in the phrases packages (no edits to upstream phrase files).
Code: `packages/console/src/pages/ApplicationDetails/ApplicationDetailsContent/LoadingScreen/`.

**For the operator (not built yet).** The coming Logto operator can own this field. Contract:

1. For each Logto application, its desired state is the whole `loadingScreen` object above (or none).
2. Write it with the PATCH above, sending **only** the `loadingScreen` key, and only when the live
   value differs. Keep its own bookkeeping under its own key, `cloud.atomi/last-applied`; the two
   never touch each other.
3. To remove the setting, patch `{"loadingScreen":null}`.
4. Core validates on read, so a typo cannot lock anyone out; read the logs for the
   `[loading-screen]` warning to see what was skipped.

### How it is wired

- Core reads the brand in [`utils/experience-brand.ts`](../packages/core/src/utils/experience-brand.ts)
  and the loaders in `utils/experience-loaders.ts`, and sends `brand` and `loaders` to both pages
  in the SSR data. The pages read them through `experience/src/shared/utils/experience-brand.ts` and
  `experience-loaders.ts`. Plain upstream Logto sends neither.
- To add a product: add its name to `experienceBrands` and a row to `loaderPresets` in
  `packages/schemas/src/types/ssr.ts`. To add an animation: add its name to `loaderAnimations` and its
  drawing to `LoadingLayer/LoadingIcon`.
- Every look keeps the same busy guard: no second submit, `aria-busy`, and a 400ms minimum hold.
- **Upgrading SnatcherSeal:** set `ATOMI_EXPERIENCE_BRAND=snatcherseal` in the same rollout as the
  first image with this setting, or its pages fall back to the upstream look.

### The `lazytax` look

- Wisp (page and section) and the butterfly (controls) are pre-rendered frames: transparent animated
  WebP in `packages/experience/src/assets/images`, so they sit on light and dark pages alike. There
  is no WebGL or script at run time.
  `wisp-loader.webp` is 160x160, 40 frames, a 3.36 second loop, 108.5 KiB (111,082 bytes), pose A
  (Wisp watching the butterfly on their hand). `butterfly-loader.webp` is 48x48, 16 frames, 800 ms,
  10.4 KiB (10,642 bytes).
- Reduced motion: an `<picture>` with a `prefers-reduced-motion: reduce` source swaps in a still of
  the same drawing (`wisp-loader-still.webp`, 4.1 KiB; `butterfly-loader-still.webp`, 1.2 KiB). Both
  files load only when they are needed.
- Wisp sits in a round glass badge: `#fffcf4` in light mode, `#363647` in dark mode (other brands:
  the page background). The circle crops the picture.
- Busy buttons use the same Shimmer as `snatcherseal`, in sky colours: pop `#b3e3ff` sweeps over
  secondary controls (a softer pop in dark mode) and a light sky sweep over the primary button.
- Frames were rendered from the Wisp puppet at 768px, reduced with a Lanczos filter, and encoded with
  `cwebp -q 40 -alpha_q 20` (page) and `-q 55 -alpha_q 30` (butterfly).

### The `snatcherseal` look

- Experience `LoadingLayer/LoadingIcon` draws nitrite.argon's seal bobbing on a
  rolling wave, with bundled 48/96px portraits, navy ink in light mode and cream
  in dark mode. `Button/RotatingRingIcon` delegates to it, covering social,
  passkey and avatar controls without changing their callers.
- The shared `Button` swaps its idle label for the existing localized
  `account_center.sessions.loading` phrase immediately when busy, with the site's
  sliding words and soft Shimmer sweep. Both labels always occupy one grid cell
  to keep the width stable; busy buttons stay disabled and expose `aria-busy`.
  Words, disabled state and `aria-busy` stay together for at least 400ms after the
  busy UI commits, including quick requests. Reduced motion uses a still seal and
  an instant label swap.
  Native disabled props cannot erase the busy guard; local profile validation
  errors do not start the hold, so corrected values can be submitted immediately.
- Page and social-landing loader wrappers announce localized loading text through
  `role=status`, while the drawing stays decorative. Social buttons disable from
  the start of a pending request; social/passkey controls expose `aria-busy`.
- Focused experience unit tests cover loader variants, shared icon replacement,
  accessible busy labels and duplicate-submit prevention. No new phrases or
  first-paint spinner (the upstream HTML has none) are introduced.

## Functional patch 2: no "Powered by Logto" line on the sign-in and account pages

- Code: [`packages/experience/src/shared/components/LogtoSignature/index.tsx`](../packages/experience/src/shared/components/LogtoSignature/index.tsx)
  — the component's default export renders nothing; the upstream component stays
  in the file as a named export (`UpstreamLogtoSignature`), so a rebase conflict is
  one line at most. The sign-in app (`experience/src/Layout/AppLayout`) and the
  account center (`account/src/App.tsx`, `account/src/components/PageFooter`) both
  import this one component.
- Commit: a single `feat(experience): never draw the Powered by Logto line`, which
  also updates the upstream account-center branding unit test to expect no signature.
- **Page-only by design.** It touches no licence, subscription or entitlement code.
  The `hideLogtoBranding` sign-in-experience setting keeps its upstream behaviour
  (on OSS it stays `false`); the page simply never draws the line.
- Proof on every build: `fork/harness/no-signature.sh` boots the built image,
  signs a real user in through headless Chrome, and asserts that the sign-in page
  and the account page carry no "Powered by" text, no `.logto_signature` element,
  no `[data-logto-signature]` element and no signature guard style. The
  `no-signature-planted` job builds the same tree with only this patch reverted
  and requires the probe to see the signature on **both** pages, so the check can
  never pass vacuously.

## Functional patch 1: boot-seed of the operator credential

**Startup boot-seed of the `logto-operator` Management API credential.**

- Code: [`packages/core/src/boot-seed/index.ts`](../packages/core/src/boot-seed/index.ts)
  plus a three-line hook in [`packages/core/src/index.ts`](../packages/core/src/index.ts).
- Commit: a single `feat(core): boot-seed logto-operator M2M credential on startup`.

### Why it exists

Logto's Management API always **server-generates** application secrets and never
accepts a caller-supplied value. A freshly-deployed (or DR-restored) instance
therefore has no way to be handed a *known* operator credential through the API —
a bootstrap chicken-and-egg. The patch resolves it at the only layer that can:
a direct, idempotent DB seed that runs on **every process boot** from
`packages/core/src/index.ts`.

### What it does (create-if-absent, replace-on-mismatch, idempotent)

Engaged only when `SEED_M2M_CLIENT_ID` / `SEED_M2M_CLIENT_SECRET` are configured;
**fails closed** (crashes) if configured but blank — never a silent skip. On each
boot, inside one transaction, it ensures:

1. the `https://default.logto.app/api` Management API resource, its `all` scope,
   and the `Logto Management API access` M2M role (defensive create-if-absent);
2. the `logto-operator` M2M application pinned to the env client id/secret, with
   a retrievable `bootstrap` named secret;
3. the role granted to that application.

Repeated boots are no-ops; rotating the secret replaces the stored value while
preserving the client id; rotating the client id removes the stale app. It
touches only the operator M2M application / role rows — never the
jwt-customizer, magic-link, or token-issuance surfaces.

## Functional patch 4: fixed-code test account (off unless configured)

One permanent account for audits and app-store review that signs in by email code, where the
code `123456` always works. A fixed code is a public password, so it is fenced; with the env
unset, Logto behaves exactly like upstream.

- Code: [`packages/core/src/libraries/test-account.ts`](../packages/core/src/libraries/test-account.ts)
  (the gate) plus a few lines in [`packages/core/src/libraries/passcode.ts`](../packages/core/src/libraries/passcode.ts),
  the one place every verification code is created, sent and checked (legacy interaction API,
  experience API, Management API `/verification-codes`, account center).
- Env: `TEST_ACCOUNT_EMAIL` (the one address) and `TEST_ACCOUNT_DOMAIN` (a domain we control).
  Optional `TEST_ACCOUNT_MAX_PER_HOUR` (default 30). The chart sets them from
  `app.testAccount.email` / `app.testAccount.domain`.
- Fences, all required, else a normal random code is created and emailed:
  1. both env values set and the address is on that domain (otherwise OFF, one warning at start);
  2. the code type is `SignIn` only: never MfaVerification, Register, ForgotPassword,
     BindNewIdentifier (email change, linking), UserPermissionValidation, Generic or invitations;
  3. a user with that primary email exists and has `customData.testAccount === true` (exactly `true`);
  4. at most `TEST_ACCOUNT_MAX_PER_HOUR` fixed codes per hour per process.
- **Read-only from sign-in:** a sign-in (experience API or legacy interaction API) that would
  write to the flagged user (a password, username, linked social / SSO identity, MFA factor, any
  profile field) is refused with 403 `auth.forbidden` at the commit point, so whoever holds the
  public code cannot attach anything to the account. Never enable the account center (Account
  API) while a test account is configured: its fresh sign-in counts as identity-verified there.
- The limit is per process and per tenant: anyone can spend it (by asking for codes for the test
  address) and lock auditors out for up to an hour. Acceptable for an audit account; raise
  `TEST_ACCOUNT_MAX_PER_HOUR` or turn the account off if it is abused.
- A fixed code is never emailed (the address has no inbox to read; no SES bounces). Logto's own
  expiry, retry limit and audit log still apply. Every fixed code issued and verified writes one
  `[test-account]` log line (type and user id only).
- Tests: `packages/core/src/libraries/test-account.test.ts` (each fence, the limiter, and the
  passcode library end to end: fixed code not sent; reset, email change and other users get
  normal emailed codes).

## Upstream pin

Recorded in [`fork/UPSTREAM_REF`](UPSTREAM_REF):

| field | value |
| --- | --- |
| upstream | `https://github.com/logto-io/logto.git` |
| ref | `refs/tags/v1.47.0` |
| commit | `19e6c8f689d560e129e86943cea870b6e74c2a24` |

## Deployment requirement (UID/GID 10001 + writable alteration-scripts)

The chart runs the image as UID/GID **10001**. On **every boot** upstream's
`checkAlterationState` precondition rewrites `<cli-root>/alteration-scripts`
(`fs.rm` + `fs.cp`, resolving to `/etc/logto/packages/cli/alteration-scripts` in
the image) — upstream's own comment notes the directory is meant to be writable /
separately mounted. The baked copy is root-owned, so a pod running as 10001
crash-loops on startup with `EACCES: permission denied, unlink .../alteration-scripts/...`
**unless** that path is mounted as a writable volume owned by 10001 (e.g. an
`emptyDir`). This is upstream behavior, independent of the boot-seed patch; the
product-image SIT models it with a writable tmpfs at that path for both the schema
seed and the long-lived server. The consuming chart MUST provide the equivalent
writable mount.

## Image publication and release tags

Every gated push to `aldehyde` publishes only commit-specific image tags:
`sha-<full commit SHA>` and `1.47.0-atomi.<full commit SHA>` (with the version
derived from `fork/UPSTREAM_REF`). It does **not** update the bare `1.47.0` tag
used by existing deployments. Merging a fork patch therefore requires an explicit
image-reference change before an existing deployment consumes it.

Each platform is built on a machine of its own architecture (amd64 on `ubuntu-latest`, arm64 on
`ubuntu-24.04-arm`) and pushed by digest without a tag (`image-build`). Only the `image` job creates
tags: `fork/harness/image-join.sh` first proves each digest (an image index of exactly that platform with its
attestations), refuses a tag that already exists, creates all tags in one command and reads them back, so a
failed build half leaves no tag behind. Pull requests build and load both images and push nothing (without
attestations, which the docker exporter cannot load). The check counts attestation manifests that name their platform image; it does not read the provenance or SBOM documents.

The image is compiled once per platform, by `image-prebuild`, which starts together with the first
gates (it needs nothing). It leaves the layers in the GitHub Actions build cache; `product-image-sit`
and `image-build` read them and only load, test and publish, so the compile does not run again. The
cache has two sets of scopes: a pull request writes and reads `pr-amd64` / `pr-arm64`; only a push to
the branch or to a release tag writes `buildkit` / `arm64`, the scopes a published image is built
from, and a pull request never writes them. The scope names alone are not the wall (a pull request can
edit its own workflow): GitHub keeps a cache written by a pull request on that pull request's merge ref, which
the branch and the tags cannot read. A release tag cannot read the cache of the branch either (only the
default branch's), so a tag run compiles once. Every cache read is optional: with no cache (evicted or a
first run) the jobs build from the sources and give an image from the same sources (not byte for byte:
pnpm and apk are not pinned), and then the tested and the published image are two separate compiles. `product-image-sit` builds
before its node setup because `pnpm i` leaves `node_modules/.bin` files under `packages/` that the
`.dockerignore` (top-level `node_modules` only) does not skip; a context taken after it would not
match the one of the other jobs.

Publication is serialized per commit. If either commit-specific tag already
exists, its digest is reused without rebuilding or replacing that tag; a missing
alias is restored from the existing digest (`fork/harness/image-promote.sh`). An existing image is reused only when it is a whole index of exactly linux/amd64 and
linux/arm64, each with its own runtime image and the attestation manifest that names its digest (`fork/harness/image-shape.sh`; the provenance and SBOM content is not read); a malformed one stops the run. Conflicting existing digests and
registry errors fail closed. This keeps reruns from changing an image because of
new build timestamps or base-image updates.

The bare upstream-version tag is updated only by pushing a release tag matching
`v*.*.*-atomi*` or `atomi-*`. A release promotes the commit's existing digest;
it builds once first only if that commit has never been published. All publication
still waits for every product gate; no `latest` tag is published. Manual dispatch
is unavailable because GitHub requires the workflow on the repository's default
branch (`master`), while this fork workflow lives on `aldehyde`. The workflow
summary lists the tags and digest, and the `published-image` artifact identifies
the commit-specific fork tag.

To deploy a fork build with the consuming chart, set `image.tag` to one of its
commit-specific tags and `image.alterationTarget` to the bare upstream version
(for example `1.47.0`). Prefer pinning the reported digest where supported.

## Upgrading upstream

An upgrade is a plain `git merge` of the new upstream release tag:

```bash
fork/upgrade.sh v1.48.0   # merge, re-pin, rebuild, re-test
```

Conflicts, if any, are confined to the files the fork edits: the boot-seed and its hook, the
`LogtoSignature` component and its account-center unit test, the experience loader and button
components and their unit tests, the SSR middleware (`koa-experience-ssr.ts`), the application details
page of the Admin Console (`ApplicationDetailsContent/index.tsx`, three lines), the test-account guards,
`.github/workflows/commitlint.yml`, `.github/workflows/main.yml` (the databases of the account link
tests) and `.scripts/package.sh`.

Upstream tests stay as upstream wrote them. Change one only where the fork changes that behaviour on
purpose, and say why in the test.

**Never force-push `aldehyde`.** Push a new branch, open a PR, and land it with GitHub's **merge
commit**. Never **squash** or **rebase-merge**: both make git forget which upstream release the fork
contains, so the next merge would conflict everywhere.

## Test coverage & boundary

CI is [`.github/workflows/atomi-product.yml`](../.github/workflows/atomi-product.yml).

| gate | how | where it runs |
| --- | --- | --- |
| lint + typecheck of the fork patches | `eslint` + `build:test` / `tsc --noEmit` | `patch-quality` job |
| boot-seed idempotency | `fork/harness/run.sh` S3 | real Postgres |
| mismatch rotation (secret + client id) | harness S4, S5 | real Postgres |
| DR self-heal | harness S6 | real Postgres |
| Management API resource / scope / role + grant | harness S2 | real Postgres |
| non-destructive named-secret handling | harness S7 + authenticated API CRUD/reboot | real Postgres + built image |
| concurrent replica startup | harness S8 (six simultaneous boots) | real Postgres |
| fail-closed on blank config | harness S1 | real Postgres |
| Management API core endpoint (live) | schema-seed + boot exact image as UID/GID 10001, mint M2M token, call `/api/applications` | `product-image-sit` job |
| named-secret CRUD / retrievability | create, list, rename, reboot, re-read, and delete via authenticated Management API | `product-image-sit` job |
| jwt-customizer script engine | run the customizer in the image's local VM via `POST /api/configs/jwt-customizer/test`; assert claims projected from `context.user.customData` and `environmentVariables` | `product-image-sit` job |
| one-time-token / magic-link | issue via `POST /api/one-time-tokens` then redeem via `.../verify`; assert `active -> consumed` | `product-image-sit` job |
| no "Powered by Logto" on sign-in + account pages | headless Chrome on the built image, real sign-in, DOM + text assertions (`fork/harness/no-signature.sh`) | `product-image-sit` job |
| that check is not vacuous | same tree with only the page patch reverted must show the signature on both pages | `no-signature-planted` job |
| account-center branding unit test | upstream jest test, updated to expect no signature | `patch-quality` job |
| seal loaders + Shimmer busy buttons | focused experience jest tests + component lint/stylelint | `patch-quality` job |
| per-app loading screen: checks, precedence, picture URL, CSP, one warning, no leak | core, schemas, experience and console unit tests | `patch-quality` job |
| multi-arch image (amd64 + arm64), commit-specific tags + digest; bare version only on explicit release | gated `docker/build-push-action` after every preceding job | `image` job |

`jwt-customizer` and `magic-link` remain unmodified upstream features. The fork
nevertheless gates both against every built product image because they are
load-bearing downstream contracts. Rather than stand up the full upstream
integration suite — which expects a three-endpoint dev topology (default tenant
on `:3001`, admin tenant on `:3002`, cloud on `:3003`) that a single production
image does not serve — the SIT drives both surfaces directly against the running
image through the default-tenant Management API, authenticated with the seeded
operator M2M credential:

- **jwt-customizer:** `POST /api/configs/jwt-customizer/test` runs the customizer
  script in the *same* local VM used for real non-cloud token issuance, so a
  regression in the script engine turns CI red. The test asserts claims projected
  from both `context.user.customData` and `environmentVariables`.
- **one-time-token / magic-link:** magic links are one-time-tokens underneath, so
  the SIT issues one via `POST /api/one-time-tokens` and redeems it via
  `POST /api/one-time-tokens/verify`, asserting the `active -> consumed`
  transition.

**Boundary, stated truthfully:** these canaries exercise the customizer VM and the
one-time-token lifecycle deterministically, but they do not replay a full browser
sign-in with a persisted customizer nor the end-to-end magic-link email round trip.
Those remain covered by the upstream integration suite on upstream's own topology;
reproducing that topology against a single production image is out of scope for the
one-job fork. Image publication depends on these regressions and the fork-specific
boot/API checks.

### Running the harness locally

```bash
pnpm --filter "@logto/cli..." --filter "@logto/core..." build
fork/harness/run.sh        # requires docker
fork/harness/image-sit.sh aldehyde-product-sit:local
fork/harness/no-signature.sh aldehyde-product-sit:local
fork/harness/no-signature.sh <unpatched-image> --expect-signature
```
