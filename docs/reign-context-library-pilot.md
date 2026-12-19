# Reign-local SACI / Mycelia engineering pilot

This is an application-local instrumentation implementation of the Ocotillo Intelligence State-Aware Context Intelligence (SACI) protocol. It is not a scored experiment, research result, or activation of cross-product data exchange.

## Authority and scope

- PostgreSQL source rows remain authoritative. Current published CMS records are projected at write time in the same transaction; the version ledger is a derived store.
- Sources are allowlisted: active services and visible public prices, staff service prices, published articles, public gallery sections/item metadata, public business profile and consultation messaging, internal rate card, explicitly published consultation availability. Draft posts, private CRM/lead data, arbitrary settings, credentials, and sessions do not enter this library.
- New versions carry logical ID, immutable version ID, source table/key/locator, tags, SHA-256 of projected content, scope, observed time, effective time when known, expiration, DB actor and predecessor. The head pointer selects current approved authority; a withdrawal event retires an old head. Earlier versions are retained locally, not eligible for normal retrieval. Existing rows backfilled without a known effective date retain null valid_from. Authenticated mutation routes propagate the verified user ID and role transaction-locally; background/backfill or direct SQL mutations retain the database principal with unknown user ID, not a guessed human attribution.
- Availability is an administrator-published summary with a finite expiration, not a calendar integration, booking, or guarantee. No native booking calendar is present in the current Reign backend. Connect the actual calendar/provider in a separate change after its source and disclosure policy are confirmed.

## Retrieval and use

The compiler filters by scope, current authority and temporal validity before lexical/intent selection. It compiles only bounded relevant records, carries locators/versions into the model prompt, and returns a source manifest with hash, context character count and assembly timing. Customer chat checks selected head versions and existing business graph again after inference; changed authority triggers a fresh deterministic response, not stale model output. Staff model chat checks current context before returning and requests a retry after changes. Existing action confirmation remains governed by its original authorization and business graph recheck. This pilot does not enable native local-model writes.

The workspace administrator can inspect inventory and publish/withdraw an expiring consultation availability summary. The API enforces root/admin scope. Existing CMS service, gallery, post and supported settings writes require no separate manual refresh.

## Validation

Run versioned migrations against a dedicated test database, then existing unit/integration suites and synthetic compiler fixtures. Integration coverage checks source creation, update, old-version exclusion, hidden prices, unpublishing, expiring availability, permission gates and deny-by-default settings. Do not use production customer records for research. The broader SACI protocol's independent analysis, frozen dataset, matched baseline arms, and human adjudication are still required before making comparative or grant-facing performance claims.

## Deployment gate

Open the staging PR for review; run CI and migrate a dedicated staging database with a tested backup/rollback plan before a staging run. Read the admin context inventory and exercise actual chat against synthetic staging fixtures. Record context assembly and response latency plus missing/stale source errors. Do not promote to production until separate contractor chat, actual calendar authority, retention/backup and role-specific retrieval have been verified. No raw Reign corpus, prompts, or CRM records are exported to the central Context Fabric research repo.
