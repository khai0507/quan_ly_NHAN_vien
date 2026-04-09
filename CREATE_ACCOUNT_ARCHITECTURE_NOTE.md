# Create-account flow: architecture fit note

## Current fit vs clean sequence-diagram layering

Overall match: **good, but not fully clean**.

Roughly, the current flow is:

1. `routes/directory.ts` controller accepts `POST /api/accounts`
2. `logic.ts::sanitizeUserInput()` parses/normalizes input
3. `logic.ts::validateUserRelations()` checks uniqueness/link rules
4. `accountService.ts::createAccount()` hashes password, creates user row, resolves linked employee email, sends notification email, writes audit log, saves store
5. `store.ts` persists through file store or SQL Server bridge

That maps reasonably well to a controller → validation → service → db flow, and role assignment is at least captured explicitly in `buildRoleAssignment()` audit metadata.

## Main gaps

- **Controller still coordinates too much**: route layer calls both sanitize + validate before entering service, so orchestration is split between controller and service instead of fully centered in one application service.
- **Validation is fragmented**: parsing/shape validation lives in `logic.ts`, password-policy validation lives in `passwordSecurity.ts`, and relation checks are separate from account creation/update orchestration.
- **Service mixes business flow with side effects**: `createAccount()` handles persistence, role-assignment audit metadata, and mail delivery in one function.
- **No dedicated repository boundary**: service reads/writes the in-memory db model directly through `store.get()` rather than through a user/account repository abstraction.
- **Role assignment is implicit metadata, not a first-class step**: there is no separate policy/role-assignment component; assignment logic is only materialized in audit payloads.

## Recommended cleanup path

1. Add an `AccountApplicationService` entrypoint that owns the full create/update sequence.
2. Move account-specific parsing + business validation into a dedicated account validator module.
3. Keep route handlers thin: auth, deserialize, call service, return DTO.
4. Extract persistence operations behind store/repository helpers (`findUserByUsername`, `createUser`, `linkEmployee`, etc.).
5. Keep role assignment as an explicit step/policy object even if it still only writes audit metadata for now.
6. Keep mail/audit as explicit post-persist side effects so the main account creation path stays easier to reason about and test.

## Bottom line

The implementation already resembles the intended sequence, but it is still **route-led rather than service-led**. If the goal is a clean sequence-diagram architecture, the next improvement is not a rewrite—just pull orchestration inward so controller code becomes thinner and account flow rules live in one dedicated service boundary.
