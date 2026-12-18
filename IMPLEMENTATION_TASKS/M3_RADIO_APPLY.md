# M3: qualified same-radio restore and apply

## R01. Build the reviewed operation and recovery engine

**Priority:** P1. **Depends on:** B03, B04, E02.

**Work:** Generate an explicit add/change/delete plan from fresh target bytes and
baseline hashes. Add one-operation-at-a-time protection, write-ahead recovery
records, per-file completion, cancellation boundaries and verification.
Decide where recovery state/backup is durably retained before mutation.

**Acceptance/tests:** Changed baselines, permission loss, close/write errors,
quota failures and disconnects stop safely and report affected files. Recovery
does not resume against an unverified target. Do not claim all-files atomicity
or guaranteed free-space checks that browser APIs cannot provide.

**Implemented as an unreleased, synthetic-target-tested file-I/O foundation.**
The provenance-bound core builds explicit add/change/delete file plans from
genuine B03 source data and fresh full target captures, retains exact original
backups and replacement payloads, and verifies per-file/final inventories.
Only files with existing parents are supported; no inferred deletion,
directory mutation, path normalization or `RADIO/` changes. Model/active/RF/
same-unit qualification is still a future caller boundary, not inferred here.

Recovery uses a new empty UUID child of a separate ordinary offline parent:
`original.zip`, `plan.json`, verified payloads and append-only hash-chained
events. Native handles, plan hash and journal-tail anchors are retained and
read back in IndexedDB. In-process/Web Lock admission protects this browser
origin, not external actors. Backup/plan/payload and durable intent precede
each target mutation; write/close/readback precede recorded file completion.
Reports expose partial changes, stages/paths, unexpected content and independent
journal/abort failures. No rollback, recovery-file overwrite or automatic cleanup.

Explicit same-bound-target reselection, intact stored material and a fresh
private inspection are required to resume. Known post-images are acknowledged
without rewriting; unknown partial bytes, altered/unanchored records, cleared
bindings or changed target content block automatic continuation. Cached
completion flags are checked against the retained event. The external backup
remains available if browser metadata is lost; no target is guessed.

Unit and real Chromium OPFS/IndexedDB/reload/Web Lock checks exercise these
boundaries using synthetic data only. R01 exposes no public apply controls,
does not change source read-only ports and provides no OS-picker, model/
hardware or radio-write qualification. R02–R04 gates remain in force.
See README for finite bounds, storage-loss/partial-failure policies and focused
`Operations.test.ts` / `operations.spec.ts` commands.

## R02. Apply/restore selected models to the same radio

**Priority:** P1. **Depends on:** R01, E06.

**Work:** Require a retained, reopened-and-verified backup, supported source/target
profiles, explicit destination selection, a reviewed diff and read/write consent.
Start models-only: leave radio settings and unrelated custom content unchanged.

**Acceptance/tests:** No silent delete-all-models operation or auto-apply on open.
If an operation needs an active-model settings update, block it until R03 can
perform that supported change. Write controls stay unreleased until R04 passes.
Folder names/USB identifiers alone are not proof of a physical radio's identity.

**Implemented as read-only models-only review with synthetic-only execution
qualification; public radio apply remains hard-blocked until R04.** The B03
Restore panel requires a retained archive declaration, reopens and re-inspects
the selected source, checks logical manifest/payload equality and requalifies
actual native data under explicit Pocket ELRS/v2.12.4 context. A separate
read-only native target picker requests `mode: "read"`; no automatic target
selection, write permission or apply occurs.

Both complete contexts require valid radio checksums, native slots 0..59 and
existing numeric active membership. Complete calibration, control and
registration data plus captured protected hardware fields must match.
Missing/mismatched data blocks without override or settings replacement.
This is a conservative mismatch guard, not physical authentication or
hardware-equivalence proof; explicit operator same-physical-radio confirmation
is also mandatory. Unknown/mixed/ambiguous native organization, labels/color,
legacy and loose-file conversion remain excluded.

Only explicitly selected same-filename model additions/replacements and
target-model deletions are planned against a fresh full target baseline.
Active-model deletion and delete-all attempts block until R03. All radio bytes,
saved active declaration, unselected models, notes, assets and empty directories
remain exact. RF/module/receiver IDs are unchanged with explicit conflict/
unknown-compatibility review; source notes are not transferred and sidecar
ownership is never inferred. Source/context changes release target review;
selection/operator changes invalidate plans. Cancelled pickers retain previous
review, while accepted failed replacements release old targets/plans.

Private provenance-bound synthetic execution additionally requires write/
recovery and RF/notes review, uses R01's retained full original backup,
separate offline recovery folder, write-ahead journal and fresh per-file/
final readback, and supports verified same-bound-target reload recovery.
No-op plans create no recovery material or target writer. R01's partial-failure,
storage-loss, static-target and non-atomicity limits still apply.
Domain/UI tests and isolated Chromium OPFS/IndexedDB/reload checks cover
protected mismatches, changed baselines, exact preservation, public blocking
and synthetic-only admission. Cross-browser source checks need no target
permission; unsupported native cases explicitly skip. No actual OS/source/
radio files or hardware behavior are qualified. See README for commands and
the unreleased boundary.

## R03. Add protected radio-settings restore

**Priority:** P1. **Depends on:** R01, R02, F04.

**Work:** Make settings restore a separate explicit mode. Apply only supported,
reviewed fields while retaining target calibration, hardware-specific and
unowned fields. Recompute required checksums and review active-model references.

**Acceptance/tests:** Target calibration survives model/settings transfer.
Unknown hardware fields are not replaced from an archive. Missing/corrupt target
settings or unsupported versions block apply. Exact same-unit disaster recovery
is a separate X02 policy, not an implicit override. [S6-S8]

**Implemented as separate read-only protected-settings review with
synthetic-only execution/recovery checks; public writes stay hard-blocked until
R04.** B03 retained-source reinspection and explicit Pocket ELRS/v2.12.4
source/target qualification reuse R02's complete protected-context mismatch
guard plus retained/same-unit operator declarations. Missing/corrupt/
unsupported or mismatched contexts block without override; matching fingerprints
do not authenticate a physical radio.

Only explicitly selected existing source/target `speakerVolume` (-12..11
native) and an optional existing target active slot 0..59 are supported.
Source active membership is informational, not auto-applied; missing models
or fields are not inserted. Fresh full target baselines precede target-based
scalar-range/CRC reconstruction and requalification. Calibration/hardware/
registration, `currModelFilename`, unknown/unowned bytes and every model,
note, asset and empty directory remain exact. Settings/RF/active-membership/
preservation review is explicit; no rebinding or broader settings transfer.
No-op calls no writer or recovery-folder creation.

R01's generic version-1 plans/recovery still reject all RADIO mutations.
The specialized settings planner reconstructs only one existing
`RADIO/radio.yml` replacement and records a pinned-profile/settings policy
in version-2 metadata. Reload inspection replays selected commands against
the retained original target, checks model membership and demands exact
payload equality. Unknown policies, extra/broader operations, protected/unowned
payload edits, altered/unanchored artifacts and unknown images block recovery.
Independent original backup, durable intents/readback and explicit same-bound-
target recovery retain R01's partial-failure/storage-loss/non-atomicity limits.

The separate UI uses only an explicit read-mode target picker, selects nothing
automatically, invalidates changed source/target/settings/operator reviews
and joins shared busy/cancel/stale/unmount gating. Public UI and handler remain
independently blocked; synthetic execution additionally requires all settings/
RF/write/recovery acknowledgements and marked OPFS target/recovery handles.
Combined model/settings operations are deferred and R02 active deletion
remains blocked. Focused domain/UI tests plus real Chromium OPFS/readback/
reload recovery and cross-browser source review cover these boundaries.
No actual OS/source/radio files or hardware behavior are qualified; see README
for supported fields, versioned recovery limits and commands.

## R04. Qualify and release radio-write capabilities

**Priority:** P1. **Depends on:** R02, R03.

**Work:** Record real Pocket ELRS/v2.12.4 bench tests for supported OS/browser combinations,
model reload, settings integrity, interrupted operations and documented recovery.
Require explicit operator review with RF/model operation safely inactive.

**Acceptance/tests:** Read-back digests and observed radio behavior agree.
Calibration and unselected content remain unchanged. Public write UI is enabled
only for qualified profiles/operations, with limitations documented.

**Preparation implemented; qualification/release remains BLOCKED.**
[R04_HARDWARE_QUALIFICATION.md](../R04_HARDWARE_QUALIFICATION.md) supplies an
explicitly unqualified candidate OS/browser matrix, operator and independent
backup prerequisites, scoped model/settings cases, exact byte/CRC and radio
reload evidence, controlled interruption/recovery cases, private run template
and per-environment/operation release criteria. No physical trial or evidence
is implied by the kit, existing Companion checks or synthetic automation.

The current app has no supported supervised physical-write/recovery bench
entry. A separately reviewed implementation and explicit same-unit operator
authorization are required before positive hardware trials; do not bypass the
public gates or repurpose synthetic harnesses. Real backups, calibration/
binding data and raw evidence stay private outside the repository.
No application flag, write path or release gate changes are included in this
preparation. All candidate environments/operations remain unqualified until
matching real-radio results and release review satisfy this milestone.

[Backlog index](../IMPLEMENTATION_TASKS.md) | [Shared guidance](OVERVIEW.md) | [Research references](REFERENCES.md)
