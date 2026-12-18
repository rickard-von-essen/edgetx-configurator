# R04 hardware qualification kit

**Status: preparation only; no OS/browser or operation is hardware-qualified.**
Public model/settings apply remains disabled. No physical-write/reload
qualification evidence is recorded for R01-R03. Their memory/Chromium OPFS tests
and earlier Companion checks are not hardware evidence.

This kit defines future supervised acceptance work, not permission to run it.
The current application has read-only target review but **no supported physical
bench write/recovery entry**. Positive-write and physical recovery trials below
are **BLOCKED** until that entry is separately implemented, reviewed, tested and
explicitly authorized for a named target by its operator. Do not remove release
checks, change qualification flags, adapt the synthetic harness to OS handles
or use browser-console/internal APIs to bypass this boundary.

Scope and engine limitations are documented in [README.md](README.md).
The full R04 milestone remains open in
[the R04 backlog item](IMPLEMENTATION_TASKS/M3_RADIO_APPLY.md#r04-qualify-and-release-radio-write-capabilities).

## Pinned scope and exclusions

The sole candidate profile is **RadioMaster Pocket ELRS / EdgeTX v2.12.4**,
`pocket-elrs-2.12.4`, with EdgeTX reference source
`def35ad324896b45d6607d4778536b1bc5360d20`. Record the actual installed firmware
and artifact provenance; a matching filename/version string is not a physical
identity or complete compatibility check. A different variant, firmware,
native layout or protected context stops the trial rather than broadening scope.

Candidate operations are R02's explicit same-filename model add/replace and
inactive-model deletion, and R03's separate existing speaker-volume/explicit
existing-target-active-slot settings changes. Pocket native slots are 0..59.
Native speaker volume is -12..11, with a +12 display offset. R02 leaves all radio
bytes unchanged; R03 rebuilds only selected existing scalars and the CRC.

No whole-radio copy, calibration reset, RF binding/power change, firmware/SD-pack
update, labels/color/legacy/cross-radio conversion, combined model/settings
transaction, active-model deletion or exact-disaster-recovery override is in
scope. Testing a settings active-slot change does not authorize R02 active
deletion. Passing one operation does not qualify every native model field.

**Never deploy repository fixtures or generated qualification artifacts.**
[Curated settings](tests/fixtures/pocket-2.12.4/README.md) contain synthetic
calibration and cleared identities. Physical trials require the operator's own
fresh same-unit backups and deliberately reviewed bench models; do not strip
their protected data to force a match.

## Candidate OS/browser matrix

These are candidates to evaluate, **not a supported-platform declaration**.
Choose the initial row explicitly with the operator; no OS/browser version is
inferred from CI or this development machine. Record exact versions and make
separate decisions if the browser, filesystem, transport or OS differs.

| Candidate environment | Required run details                                                        | Hardware status                       | Release decision |
| --------------------- | --------------------------------------------------------------------------- | ------------------------------------- | ---------------- |
| macOS / Chrome        | OS build, browser version, SD filesystem and USB/reader transport           | NOT RUN; bench entry/evidence missing | BLOCKED          |
| Windows / Chrome      | OS build, browser version, SD filesystem and USB/reader transport           | NOT RUN; bench entry/evidence missing | BLOCKED          |
| Windows / Edge        | OS build, browser version, SD filesystem and USB/reader transport           | NOT RUN; bench entry/evidence missing | BLOCKED          |
| Linux / Chromium      | Distribution/build, browser version, SD filesystem and USB/reader transport | NOT RUN; bench entry/evidence missing | BLOCKED          |

Other Chromium browsers/versions require their own rows. Firefox and
Safari/WebKit currently retain file/download and source-review workflows;
the native target picker/write workflow is unavailable and is **not qualified**.
Native skips in Playwright are expected limitations, not passes for these
browsers. Supporting a browser also requires the actual filesystem APIs,
secure origin and persistence/permission behavior, not just its browser family.

Use the case IDs below in each run. Record `NOT RUN`, `BLOCKED`, `PASS` or
`FAIL` with an evidence reference. `NOT APPLICABLE` requires a reason and removes
that operation from the proposed release scope; it cannot satisfy a required
case. The matrix remains blocked until reviewed real results replace these rows.

## Operator prerequisites and stop rules

1. Identify the exact test revision and proposed operation/environment.
   Record a clean build, dependency lock, full automated results and any local
   bench-entry changes. A different unreviewed build invalidates the run.
2. Obtain explicit operator approval for this same physical unit and each
   planned mutation. Keep the radio/model safely inactive with no powered
   vehicle or other controllable equipment connected. Do not use binding,
   RF power, calibration or firmware changes as test actions. Stop if safe
   inactivity or target identity cannot be established.
3. Use a stable connection/power arrangement and an operator-understood mount
   mode. Record SD filesystem and USB/card-reader transport. Ensure no other
   app, radio runtime or background process is changing the selected target.
   Do not assume a mounted folder is a radio or that the filesystem is static.
4. Retain the unit's original full selected-SD backup **outside** the source/
   radio tree. Reopen it with B03 and verify that the intended SD root, all
   files/empty directories and expected exclusions were understood. Installed
   MCU/bootloader/RF firmware is not in this backup. Keep an independent
   untouched copy and confirm a known, operator-approved recovery procedure
   before attempting any future write.
5. Preflight R01's separate ordinary offline recovery parent: not the target,
   its descendant or its ancestor; each attempt uses a new empty UUID child.
   Retain origin/browser-profile IndexedDB bindings and a stable secure origin.
   No private/incognito or cleared-storage recovery assumption. Verify practical
   available storage separately; app byte limits are not free-space guarantees.
6. Require the genuine retained source, explicit Pocket profile, complete
   matching protected calibration/control/registration context and explicit
   same-unit declaration. Matching fingerprints are only a mismatch guard,
   not authentication. Missing/mismatched context means **STOP**, not override.
7. Review exact selected paths, pre/post digests, active membership, unchanged
   RF/receiver IDs, notes associations and unselected content. Select nothing
   by default. A future bench entry must acquire explicit read/write consent
   separately from current read-only review and retain recovery before mutation.

Any permission/quota/readback/checksum error, unexpected warning or file change,
lost identity/binding, uncertain partial write or radio recovery screen fails
the case and stops further mutations. Preserve source, target, original backup,
plan, payloads, journals and diagnostic report. Do not retry blindly, edit
journals, guess a target, overwrite recovery material or run automatic rollback.
Unknown partial images need separate operator-led investigation/recovery.

## Establish the automated and read-only baseline

On the exact candidate revision with the pinned Node/npm toolchain, run:

```sh
npm run format:check
npm run typecheck
npm run lint
npm test
npm run test:smoke -- --workers=1
```

`test:smoke` builds and manages its own preview server. It must not be pointed
at a radio or repurposed as a physical-write runner. Its native tests use
synthetic origin-private targets only. CI success is a prerequisite, not a
replacement for the hardware cases. Current setup/commands are in README.

| Case | Required action/evidence                                                                                                              | Expected boundary                                                                |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Q00  | Record exact build/profile/environment and separate source, target and offline recovery locations using private aliases               | No inferred identity; prerequisites and operator consent recorded                |
| Q01  | Reopen the retained same-unit backup; select the real target through read-only review                                                 | No automatic target, write permission, recovery creation or mutation             |
| Q02  | Exercise selection cancellation and declined read permission; retain the prior valid review                                           | Explicit diagnostic; no lost source or accidental replacement/write              |
| Q03  | Review source/profile/protected mismatch, corrupt data, aliases, incomplete capture and stale-baseline rejection using offline copies | Missing/unsupported/mismatched data blocks; no repair, defaults or bypass        |
| Q04  | Review model/settings no-selection, invalid/absent slot, active deletion and unsupported fields using offline copies                  | Explicit selection only; active deletion and broader settings remain blocked     |
| Q05  | Check public controls/handlers and synthetic-target admission                                                                         | Public apply stays blocked; ordinary OS handles cannot enter synthetic execution |

Q03-Q05 negative/corruption cases do not require corrupting a real SD card.
Automated coverage can support them, but record separately any actual OS-picker
or permission observation. Passing these cases alone cannot qualify writes.

## Future supervised successful-write cases

**All cases in this section are currently BLOCKED by the missing reviewed
physical bench entry and operator evidence.** Do not simulate a pass by manually
copying a generated file or running private exported functions. A future bench
entry must preserve R01 retention, permission, plan provenance and recovery
checks and be recorded with the tested revision.

Before each case, capture a fresh target/baseline and review the exact operation.
Use non-flight bench models from this unit with understood RF configuration.
Keep complete before/after inventories privately. Do not invent a safe model
by inserting guessed RF defaults or rewriting receiver IDs.

| Case | Explicit selected operation                                                                                                          | Required result beyond normal completion                                                        |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| W00  | Selected identical model/settings no-op                                                                                              | No target writer or recovery-folder creation; exact inventory unchanged                         |
| W01  | Add a reviewed same-unit source model to an empty numbered target slot with an existing MODELS parent                                | Only the named model file added; no slot/ID rewriting or source-note transfer                   |
| W02  | Replace one inactive target model from the same-unit backup                                                                          | Only its reviewed bytes replaced; all radio/sidecar/unselected data exact                       |
| W03  | Delete one explicitly selected inactive model                                                                                        | Only that file removed; active slot/model and all notes/assets retained                         |
| W04  | Replace the saved active slot without changing its number, only if proposed for release                                              | Exact selected model content and observed active-model reload; no hidden radio/reference change |
| W05  | Restore only an existing qualified source speaker volume                                                                             | Native value/display +12 offset correct; only its scalar and required CRC differ                |
| W06  | Explicitly select a different existing target active slot                                                                            | Correct existing target model becomes saved active; no model/ID/source-active copy              |
| W07  | Select volume and existing active slot together in separate R03 mode                                                                 | Only those two scalar ranges and CRC differ; all other target bytes exact                       |
| W08  | Re-select/review after a benign external change on an offline target copy, and test declined write consent in the future bench entry | Stale plan/declined consent makes no target mutation; no stale-success report                   |

For **every changed target case**, require all of:

- The independent original backup, actual recovery plan/payloads, intent and
  verified/completion records are retained and readable. Per-file/final fresh
  size/SHA-256 and exact path/type/empty-directory inventory match the reviewed
  expected result, not a golden generated from the observed output.
- R02 retains every radio byte, unselected model and sidecar/asset. R03 permits
  only selected existing volume/active scalar bytes plus required CRC; calibration,
  registration, hardware, `currModelFilename`, unknown/unowned content and all
  model/sidecar/asset bytes remain identical to the **target**, not the source.
  No checksum bypass or serialization/normalization is accepted.
- The operator safely unmounts/disconnects according to the supported storage
  mode before normal radio use. On the actual unit, record model names/slots,
  intended active selection, volume display where applicable, settings loading
  without checksum/recovery/default-reset warnings and unchanged relevant
  control/calibration configuration. Do not recalibrate or operate equipment
  to make a failing observation pass.
- Remount/read the result independently. Distinguish immediate app-written bytes
  from later firmware-written content; record any firmware normalization,
  runtime/counter change or unexpected file separately. Do not silently drop it
  from the comparison. A difference needs explained evidence and explicit
  acceptance before the affected case can pass.

Companion opening can supplement these observations but cannot replace the
radio readback/reload checks or prove whole-model/hardware equivalence.

## Future supervised interruption and recovery cases

First exercise fault/corruption injection only on disposable offline copies.
The current synthetic suites already cover many engine boundaries; record that
as automated evidence, not an actual-radio result. A future reviewed bench entry
must expose controlled cancellation at known engine boundaries and real
same-target/parent reselection after reload. Do not improvise sudden power/USB
removal or corrupt live radio settings to manufacture an interrupted write.
An actual disconnect/power-loss trial needs a separate reviewed operator safety
and recovery procedure; without it, do not claim that behavior qualified.

| Case | Interruption/recovery boundary                                                                                                             | Expected result/evidence                                                                                    |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| I00  | Cancel before retained preparation/intent                                                                                                  | No target mutation; any partial recovery setup reported and retained                                        |
| I01  | Cancel after retained intent but before mutation                                                                                           | Known pre-image; explicit fresh inspection/review can continue only on the same bound target                |
| I02  | Interruption after commit with known post-image but before completion acknowledgement                                                      | Post-image verified/acknowledged without repeating the mutation                                             |
| I03  | Cancel after a verified file in a multi-file R02 plan, then genuinely reload the page                                                      | Same target/parent/native bindings and all artifacts required; only pending work continues                  |
| I04  | Reload R03 recovery with its version-2 settings policy                                                                                     | Replay against retained original target matches the exact permitted payload; model membership remains valid |
| I05  | Unknown partial bytes, changed unselected data, same-name cloned target, altered/truncated artifacts or policy on offline copies           | Continuation blocked; honest affected-file/stage report and no guessed target/rollback                      |
| I06  | Missing origin/profile bindings, permission loss, quota/write/close/readback or journal failure on disposable copies/controlled test setup | No false completion; last confirmed intent/completion and potentially changed paths preserved               |

Record which interruption stages were actually observed on the named hardware/
transport and which remain synthetic or blocked. Native APIs provide no all-files
transaction, conditional create/delete or protection from external writers.
Loss of browser bindings can block automatic continuation while the independent
offline backup survives. A known post-image is not a durable completion event
until the recovery journal/readback confirms it.

After any successfully resumed physical case, repeat the W-series preservation,
radio-observation and independent remount checks. Partial/unknown outcomes are
not passes and must not be hidden by repeating the run from a reset target.

## Private run evidence template

Copy this template into a **private location outside this repository**.
Use non-identifying unit/location aliases. Do not commit raw backups, recovery
payloads, screenshots containing owner/registration/binding data, logs with
private identifiers, private paths or calibration values. Public summaries
should contain only reviewed non-sensitive results. Integrity hashes are not
authentication; keep linkable unit-data fingerprints private too.

```text
Run alias:
Status: NOT RUN / BLOCKED / PASS / FAIL
Proposed operation scope and case IDs:
Tested application commit and clean/modified-build state:
Bench-entry review/authorization reference (or BLOCKED: unavailable):
Node/npm/lock and automated-result references:
OS exact build / browser exact version / secure origin:
SD filesystem / radio USB mode or card-reader transport:
Pocket ELRS / actual installed EdgeTX version and artifact provenance:
Private same-unit alias / operator same-unit and safely-inactive confirmation:
Source backup scope, retention/reopen result and private digest reference:
Independent untouched original and understood recovery procedure:
Target baseline and independent offline recovery-parent aliases:
Protected-context comparison / no-override confirmation:
Selected paths, native values, active membership and RF/notes review:
Explicit read-only selection / later separate write/recovery consent:

Case ID:
Expected result established before mutation:
Observed result and status (do not overwrite failed attempts):
Immediate full before/after inventory and per-file size/digest references:
Protected/unowned/model/notes/assets/empty-directory preservation evidence:
Retained original / plan version and policy / payload / journal references:
Intent/completion sequence, failure stage/path and possible partial changes:
Actual interruption stage or NOT RUN (synthetic evidence separately labeled):
Genuine reload / same-target-parent-binding / known-image recovery evidence:
Observed radio model/active/settings/CRC-warning behavior:
Independent remount result and any firmware-written differences:
Private evidence references / unexplained discrepancies:

Overall disposition: BLOCKED unless every required case passes
Unrun/unsupported cases and exact excluded operations:
Proposed qualified OS/browser/transport/operation subset, if any:
Review reference and release decision (default: DO NOT RELEASE):
```

## Release decision

R04 is **not complete** when this kit, CI or synthetic checks pass.
Require reviewed actual results for the proposed profile, OS/browser/transport
and **each** operation's required W/I cases, with independent byte preservation
and observed radio behavior in agreement. Any missing required evidence,
unexplained change, failed case or unsupported recovery path blocks that scope.

A separate reviewed implementation/release change must define the exact
qualified subset, explicit permission/operator UX, documented recovery path
and regression tests before enabling it. Public UI and handler gates must agree;
do not flip a global profile flag to imply untested operations/platforms passed.
Keep unsupported environments/operations blocked and document their limits.
Any relevant codec, writer, recovery, hardware/firmware, transport or browser
change requires impact review and rerunning affected qualification cases.

Current decision for every candidate row: **DO NOT RELEASE**. Remaining blockers:
reviewed supervised bench access/recovery UX, explicit real-unit/operator
availability and authorization, actual per-case evidence, and release review.
