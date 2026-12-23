# M4: broader Companion editing and tools

## C01. Add shared source/switch/reference controls

**Priority:** P2. **Depends on:** F04, E02.

**Work:** Build capability-driven selectors and typed references for controls,
switches, channels, curves, global variables and telemetry sources.

**Acceptance/tests:** IDs, inverted switches, units, unavailable controls and
references retain correct native meaning across edits. No guessed mapping from
another board or generic global enum list. [S9]

**Implemented as a qualified Pocket reference foundation and timer-trigger
adoption, not broader editor/export support.** Shared options reuse the existing
native source/switch decoders and profile bounds for controls, physical/logical
switches, inputs, channels, trainer channels, GVars and flight-mode references.
Labels retain native index bases, inversion and units; profile declarations
do not establish physical availability or named model definitions.
Unknown/unsupported current values remain raw/unavailable with no NONE fallback
or guessed curve/telemetry ID/unit mapping. Legacy current spelling and exact
no-op bytes are retained.

`NativeReferenceSelect` is shared by existing timer `swtch` fields and read-only
model reference inspection. The timer picker sits alongside the retained raw
input and updates the same pending text; missing fields receive no defaults.
Existing atomic name/timer commands, notes input, undo/redo, root dirty/busy
guards and reviewed export invalidation remain unchanged. No export whitelist
or input/mix/output/curve/telemetry writer is added.

Model details reuse the bounded captured native scalar view, preserving partial
rows and explicit 500-field/256-character display notices without rereading or
changing originals. Source/switch semantics require explicit matching context;
unknown and curve/telemetry metadata stay visibly read-only. The inspector
never qualifies an unsupported document for editing. Focused domain/UI tests
and Chromium/Firefox/WebKit choice/inspection/unchanged-download/native-export
checks cover these boundaries. See README for commands. Further mappings and
editor coverage require their own qualification; R04 public writes remain gated.

## C02. Add Inputs editing

**Priority:** P2. **Depends on:** C01.

**Work:** Support ordered input lines, sources, weights, offsets, curves,
activation conditions and copy/insert/move/delete.

**Acceptance/tests:** Default channel order is respected, not hard-coded.
Reference updates and ordered multiline behavior match pinned firmware/Companion
fixtures; preview graphs are labeled with their supported scope. [S4, S9]

**Bounded read-only Inputs reference inventory implemented; updates remain
pending.** Model details reuse their first-500-scalar capture and the existing
C01/native source codecs for `expoData`/`mixData` srcRaw/weight/offset paths.
Only explicit bounded ordered sequences of mappings are recognized. Active
channel declarations require canonical native chn 0..31, explicit mode1..3 and
a supported Inputs source; repeated definitions remain separate locations.
Inputs srcRaw retains its virtual-Input exclusion, while percent references
retain qualified virtual Inputs. Native IDs/inversion/raw values and paths stay
exact; unavailable, non-scalar or unsupported known-path fields remain unresolved.

Explicit Input selection marks recognized affected locations/counts; no first
selection, name/default inference, renumbering/write plan or model mutation.
Coverage is always partial. Pinned def35ad Companion modeldata.cpp/h source/
source-number reference updates and inputs.cpp channel/name updates confirm
broader paths, including curve parameters and function-dependent operands.
Input names, other curve/function contexts, unknown logical-switch functions, heli, telemetry,
scripts and all other fields stay unclassified instead of guessing by token.
Missing definitions or zero recognized references do not prove unused Inputs,
complete coverage, firmware behavior or hardware availability.

The browser panel describes captured originals, never pending/applied drafts,
and resets on model/profile/source changes without altering dirty/busy guards
or export/collection ownership. Cap/256-character notices retain visible rows
and underlying raw data. Unsupported context cannot gain mapped identities or
edit eligibility. Focused domain/UI and three-browser model workflows cover
explicit/forged/busy selections, repeated/native endpoint/inverted references,
partial/unknown/capped views and unchanged original downloads. All prior
YAML/ETX payloads remain exact. Full C02/reference updates and R04 writes remain
pending; no actual private/hardware qualification is claimed for this inspector.

**Read-only logical-switch source operand coverage implemented.** Matching
def35ad `logicalswitchdata.h/.cpp`, `edgetx/yaml_logicalswitchdata.cpp` and
`yaml_modeldata.cpp` pin native logicalSw string-keyed slots0..63, FUNC_* tokens
and the comma-separated def scalar. The eight threshold functions identify
only the first source operand; FUNC_EQUAL/GREATER/LESS identify both.
NONE/AND/OR/XOR/STICKY/EDGE/TIMER have no recognized Input-source operands.
Preserve entire raw def/function tokens, exact operand text and one-based
operand metadata at the real scalar path. Repeated operands remain distinct
recognized locations, not fabricated YAML child paths or unique-field counts.

Only two explicit single-line operands are inspected for source families;
unknown/missing functions, non-scalar fields, unavailable source tokens and
malformed/multiline/Lua comma-bearing definitions remain raw/unresolved.
Known source operands can remain visible beside an unresolved other operand.
Threshold, switch/timer operands and andsw never become Inputs by token shape.
No threshold units/ranges, logical function, timing or firmware behavior is
evaluated. NativeEdit/edit/export ownership and always-partial coverage remain
unchanged; no complete reference-update/Companion-parity claim or renumbering.
Focused domain/UI and three-browser checks exercise family distinctions, raw
inversion/repeated paths, unknown/capped/context handling and exact originals.
Full C02, all remaining mappings and source/radio/R04 release remain pending.

**Read-only Diff/Expo source-parameter references implemented.** Canonical native
curve.type0/1 qualifies only symbolic Input references in existing expoData/mixData
curve.value scalar paths under the same bounded sequence/profile/version context.
Pinned def35ad curvereference.h/.cpp, sourcenumref.h/.cpp and
edgetx/yaml_mixdata.cpp/yaml_expodata.cpp define type and shared source-number
encoding; modeldata updateCurveRef confirms Diff/Expo source-reference scope.
Retain raw type/value, real path, native index and inversion with explicit
Diff/Expo parameter-source labels. NONE ambiguity remains unresolved, never zero.

Bare numeric values are not decoded into Input IDs, including possible numeric
source encodings. Function/custom/noncanonical/unknown/missing/non-scalar and
unsupported symbolic forms remain raw/unclassified. No generic curve-ID/unit
mapping, source/GVar calculation, source-valued graph, normalization, default or
firmware evaluation. Existing literal pair editing/math/preview, NativeEdit,
source-certified output and collection ownership remain unchanged. Focused
domain/UI and three-browser cases cover supported endpoints/inversion, excluded
forms/context/caps, exact original downloads and all prior payloads. Coverage
remains partial; full C02/remaining mappings/renumbering/source-radio/R04 remain
pending. See README for the single source-parameter test and workflow commands.

**Read-only model special-function source references implemented.** Pinned
def35ad constants.h/CustomFunctions capability64, customfunctiondata.h/.cpp,
edgetx/yaml_customfunctiondata.cpp/yaml_modeldata.cpp define customFn string
slots0..63 and whole comma-separated def. Complete VOLUME/BACKLIGHT source,enable
and PLAY_VALUE source,enable,repeat forms have source operand1; ADJUST_GVAR
targetGV,mode,parameter,enable has source operand3 only in Src/SrcRaw mode with
canonical target0..8. Preserve raw definition/function/mode/source/position,
actual scalar path and native Input index/inversion, never fabricated child IDs.

Other actions, Cst/IncDec/GVar/unknown modes, numeric/switch/file/script/flag/repeat
operands and global/radio functions remain unclassified. Canonical storage bounds
do not establish physical availability. Missing/non-scalar/malformed/multiline/
Lua and legacy omitted-enable/repeat forms stay raw without guessed defaults.
Known sources may remain beside unresolved flag/repeat text; syntax checks do
not evaluate activation, repeat behavior or execute functions/scripts/GVars.
Existing captured-original/explicit-selection/reset/busy/dirty guards,
NativeEdit/editor/export/collection ownership and all write gates stay unchanged.
Focused domain/UI and three-browser cases cover supported modes/positions,
excluded operands, raw metadata, context/caps and exact original downloads.
All prior payloads remain exact. Full C02, other reference mappings, function
editing/simulation and source/radio/R04 release remain pending.

**Existing-line RAM editing and scoped offline export implemented; full C02
remains pending.** Existing ordered `expoData` sequences of 1..64 lines are inspected
under explicit Pocket context, with captured active-mode/channel/source bounds
and no assumed AETR order. Only existing source, weight/offset, switch and
flight-mode scalars can change. Channels, order, modes, curves, trim, scale,
names and unowned bytes remain exact; missing/invalid/unsupported shapes or
fields do not gain defaults, insertion or normalization.

C01 source pickers use the pinned Inputs source context (no NONE/virtual Inputs);
weight/offset source references use their separate context. Unsupported
telemetry/script/trim mappings and physical/model availability are not guessed.
All pending name/timer/Inputs fields join a strict atomic RAM command while
preserving notes, history, root guards and originals. No implicit source-change
trim/scale reset or firmware simulation is included.

The separately reviewed public output boundary uses the same strict atomic
name/timer/Inputs validator, including supported existing Inputs context.
Applied valid Inputs changes are included in native model/bundle/Companion
output and reversible RAM collection commits. Pending/invalid model/notes text
still invalidates/blocks output and collection review; a partial export must
never omit Inputs. Explicit notes/offline acknowledgements, separate prepare/
download, source reconstruction, no-op/history, root/busy/cancel/stale guards
and unowned byte/member preservation remain authoritative. No source/radio
write is enabled.

`inputs:fixtures` generates four fingerprinted native/Companion baseline/edited
cases through the actual RAM engine and public native export engine after smoke
tests; their complete model bytes must match before any output is emitted.
All eight qualified YAML/ETX payloads remain unchanged. They contain synthetic
calibration, must never be deployed, and are not actual Companion reexports.
The preparatory `inputs:compare` command regenerates expectations from those
fingerprinted fixtures and the actual RAM engine, not generated metadata. It
reads only four named regular model reexports from an explicit absolute private
outside-repository directory, with 1 MiB actual-read bounds, changed-file and
resolved symlink containment checks. It compares qualified typed values,
ordered Inputs/sequences and preserved scalar/container context, rejecting
missing/extra/reordered/unqualified data without guessed defaults or repairs.
Comparison does not write either side or use a network.

The four cases have passed operator-confirmed Companion 2.12.4 opening/display
and actual private model reexport comparison. Both Companion-origin models
matched strictly. Both native-origin models matched the complete corresponding
fingerprinted Companion-origin form under the explicit
`pocket-2.12.4-inputs-paired-corpus-v1` comparison-only policy. Its baseline/edited
expected model SHA-256 pins bind the exact ten non-Inputs metadata differences;
partial combinations, changed Inputs or other unowned data still fail. No file
is repaired or normalized, and the generic strict comparator is unchanged.
A synthetic-data pass cannot authenticate Companion origin or replace human
checks; repeat actual qualification when changing the boundary. The separate
ownership review enables only these five existing Inputs fields. Focused domain/
UI and all three browser engines cover complete model/bundle/Companion output,
reversible collection commands and pending-text/invalid-context rejection.
**Separate same-channel RAM line editing and reviewed output implemented.**
A distinct exclusive model draft duplicates an existing
line adjacent to itself, moves up/down only within its captured channel, or
deletes it only when that channel retains another line. It preserves exact
retained/copied CST fragments and all other model bytes; no blank/default
insertion, channel/reference renumbering or curve editing. Supported block
sequences/mappings require consistent indentation and terminating newlines;
flow/ambiguous/unsupported shapes stay read-only. Every candidate is bounded
to 1 MiB/1..64 lines and reinspected against native/Inputs context.

Immutable originals, 100-step bounded history, rejected/no-op redo retention,
reset, explicit line/operation/review and pending/busy/cancel/stale/root guards
are covered by focused domain/UI and three-browser workflows. The separately
reviewed native model/Companion output and RAM collection boundary reconstructs
the exact captured source through a validated final origin-order projection.
An exact source certificate rejects stale plans; all captured channels must
remain represented in native order. No arbitrary replacement bytes, transient
ID replay, scalar/structural mixing or new notes-bundle behavior. Names, radio
settings, notes/assets and unrelated bytes stay exact; output/acknowledgements
invalidate on pending/source/plan/review changes. Prepare/download and collection
review remain separate, and dirty state never clears on download.

`inputs:lines:fixtures` generates eight fingerprint-derived baseline/duplicate/
move/delete RAM cases in a separate ignored directory after browser tests.
Meaningful movement uses an explicit duplicate-plus-scalar test-only source
derivation; no channel remap or combined app workflow is implied. Generated
cases are not actual Companion evidence and must never be deployed.

All eight cases separately passed operator-confirmed Companion 2.12.4
opening/display and actual private model reexport comparison. The new
`inputs:lines:compare` regenerates trusted expectations from the fingerprinted
corpus and actual RAM engines. Companion-origin cases match strictly; native
cases may additionally match only the complete corresponding pinned Companion
form under `pocket-2.12.4-input-lines-paired-corpus-v1`, accounting for exactly
the reviewed ten non-Inputs metadata differences. No partial defaults, changed
Inputs or dropped/reordered data is accepted. Shared scalar/line private I/O
reads only named outside-repository regular YAMLs, capped at 1 MiB with file/
namespace-change and symlink containment checks; no scans/network/output writes.
Data pass cannot authenticate origin or replace the separate human checks.
Public source-reconstructed model payloads now exactly match all eight qualified
RAM cases under the separate ownership review. Genuine ETX no-op and unedited
members remain exact; structural collection commands are reversible and retain
earlier applied frames. Source/radio writes and R04 release remain disabled.
**Captured-channel RAM editing and source-bound output implemented.**
The line draft can move an existing line to another already captured input
channel, append it into that group and patch only its existing channel token.
Its old channel must retain another line; no new channel, channel-ID/reference
renumbering, defaults or curve editing. Every candidate is reinspected and
preserves unrelated fields/bytes, conditions and unknown metadata.

A separately reviewed source-bound plan carries exact original bytes, captured
origin order and optional complete final target channels. Legacy origin-only
plans remain unchanged. Projection reconstructs only original fragments and
qualified existing channel tokens; reject stale/invalid/incomplete targets, new
channels, lost captured channels, incorrect group order and size/context failures.
The plan must reproduce the complete RAM draft exactly, never omit a reassignment.
Independently reviewed native YAML/genuine ETX output and reversible RAM collection
commits now use this shared projection. Explicit target/review, pending/busy/root
guards, immutable/history/no-op/redo/reset and exact original-token restoration
remain authoritative. Existing scalar editing and radio/notes/member bytes remain
unchanged; earlier collection frames and stale-source rejection are preserved.
`inputs:channels:fixtures` generates eight baseline/duplicate/moved/restored
test-only cases from reviewed fingerprints and the actual RAM engine. They are
not actual Companion/hardware evidence and must never be deployed. Channel
cases now separately passed operator-confirmed Companion 2.12.4 opening/display
and all eight actual private model reexport comparisons. Companion-origin cases
match strictly; native cases match only the complete corresponding pinned
Companion forms under `pocket-2.12.4-input-channels-paired-corpus-v1`, binding
exactly the reviewed ten non-Inputs metadata differences for each kind pair.
`inputs:channels:compare` uses fresh fingerprinted-corpus/actual RAM expectations,
the unchanged strict whole-model/ordered-Inputs comparator and shared bounded
private I/O. Generated files/expected.json are not authority; no scans/network/
writes/defaults or partial normalization. Changed channels, target-group order,
lines, conditions or unowned metadata fail. Data equality cannot authenticate
origin or replace human checks. All 40 scalar/line/channel model/archive payloads
remain exact. The separate public output engine reproduces all eight qualified
channel RAM model payloads byte-for-byte before generation/comparison. Ownership
is limited to bounded captured-origin/target offline output and reversible RAM
collection commands; source/radio writes, new channels/defaults, reference
renumbering, curve editing and hardware qualification remain blocked.

**Separate existing Inputs curve parameters in RAM implemented.**
Pinned source `def35ad324896b45d6607d4778536b1bc5360d20` agrees across
Companion `curvereference.h/.cpp`, `yaml_mixdata.cpp` and firmware
`myeeprom.h`, `curves.h/.cpp`: types 0 Diff, 1 Expo, 2 function, 3 custom.
Pocket's Companion board classification supports Inputs Diff/Expo.
This slice admits only existing literal Diff/Expo -100..100 and built-in
functions 0 identity, 1 x>0, 2 x<0, 3 |x|, 4 f>0, 5 f<0, 6 |f|.
Missing/source/GVar/custom/unknown/multiline pairs stay per-row read-only.

The separate exclusive browser draft requires explicit line/type/value and
independent review, with no automatic choices or type-change defaults.
It patches only captured type/value scalar spans from the immutable original;
block/flow mappings, unknown metadata, comments, UTF-8/CRLF and all unrelated
bytes stay exact. Native/ordered Inputs context, count/channels and actual 1 MiB
candidate size are rechecked before bounded 100-step atomic history changes.
No-op/rejected redo, exact original-token restoration, undo/redo/reset and
pending/root/profile/source/busy/cancel/stale guards remain authoritative.
Do not widen NativeEdit or existing scalar/line ownership. The separate source-bound
curve output and collection API below accepts only complete validated plans.

**Read-only applied literal curve previews implemented.**
Explicitly select an existing supported line; graph only its applied RAM pair,
never pending type/value text. Apply/undo/redo update the preview, reset or
unsupported/custom/source pairs remove it, and no data/dirty/export/collection
ownership changes. Accessible SVG/native anchors show curve-only input/output
percent over native -1024..1024, with 67 samples (step32 plus -1/0/+1).
Step jumps are split, not interpolated. Pinned f<0 has negative output below zero;
|f| is -1024 at zero and +1024 only above zero.

Pinned def35ad `mixer.cpp` expou/expo, `curves.cpp` applyCurve and edgetx.h/
edgetx_helpers.h resolution/rounding helpers define the non-extended integer math.
All 838,041 allowed integer inputs/parameters matched compiled pinned functions
through a literal-only adapter, not a firmware build/source/GVar evaluator.
Preserve Diff truncation, Expo coefficient rounding and each native shift.
Companion's curve-reference image is custom-only; these literal previews are
new Configurator views, not Companion screenshot parity. The preview is not
firmware simulation: no rates/offsets, modes/switches, trim, combined lines,
mixes/outputs, custom points or hardware evaluation. Reject unsupported input/
pairs without extrapolation or identity defaults.

`inputs:curves:fixtures` generates eight fingerprint-derived native/Companion
baseline/Expo25/Diff-30/function3 test-only YAML/ETX cases after browser tests.
Exact two-scalar model changes and unchanged radio members are checked. These
are not actual Companion reexports or hardware evidence; never deploy them.
The preparatory `inputs:curves:compare` now shares the fresh fingerprinted-corpus/
actual RAM-engine case builder and unchanged whole-model/ordered Inputs comparator.
It reads only eight named regular outside-repository YAML reexports through
shared 1 MiB private I/O, with symlink containment and file/namespace-change checks.
Generated files/expected.json are never comparison authority; no scans/network/
writes/defaults/repairs. Native cases may match strictly or only the complete
corresponding Companion form under `pocket-2.12.4-input-curves-paired-corpus-v1`,
bound by literal independent kind-pair model SHA-256 pins and exactly the same
ten non-Inputs metadata differences. Partial combinations, changed curves,
line order/count/conditions or unrelated data fail. Data equality cannot
authenticate Companion origin or confirm displayed behavior; copied synthetic
cases can pass. Focused CLI checks do not constitute actual qualification.

All eight curve cases now passed operator-confirmed Companion 2.12.4
opening/display checks and actual private model reexport comparison: native
four via the complete pinned paired-corpus policy, Companion four strictly.
This evidence applies only to the named case pairs and does not authenticate
origin or qualify broader curve behavior/hardware; data comparison alone does
not grant ownership.

**Separately reviewed source-bound curve output and RAM collection implemented.**
An exact original-byte certificate and canonical unique/increasing existing
literal pair indices reconstruct only the captured type/value scalar spans.
Reject stale sources, custom/source/missing/unknown pairs, invalid values and
size/context violations; no arbitrary replacement bytes or NativeEdit/scalar/
line ownership widening. Final plans remain valid after bounded history, reset
and discarded redo, and must reproduce the complete RAM model bytes.
Shared native YAML/genuine ETX preparation retains names/filenames, exact whole
archive no-op and every unedited member. Explicit complete-plan/offline review,
separate prepare/download, pending/source/profile/revision invalidation and
busy/cancel/stale/root guards preserve dirty state and immutable originals.
No new notes bundle, mixed scalar/line/curve session or reference remapping.

The exclusive collection curve editor independently reviews the same complete
source-bound plan. Reversible commands preserve earlier collection frames and
radio/notes/assets and reject stale reapplication atomically. Before case
generation/comparison, public source-reconstructed output must equal all eight
qualified RAM model payloads exactly. Focused domain/output/ETX/collection/UI
tests and all three browsers cover complete output, no-op, preservation,
pending/root guards and reversible history.
Custom points/graphs, simulation, reference renumbering and source/radio writes
remain blocked. Prior 56 scalar/line/channel/curve YAML/ETX payloads remain unchanged.

**Separate new/default-line RAM insertion preparation implemented.**
Append only into an already captured channel with an explicit qualified Inputs
source and review; no channel/input-name/reference renumbering or existing-line
copy/move/delete. Pinned Companion `input_data.h` clears fields to zero;
`modeledit/inputs.cpp` sets mode3/weight100; native YAML serializes all fields.
Use labeled Companion defaults: Diff0/value0, scale/offset0, switchNONE, nine zero
disabled-flight-mode bits, trimSource0 and empty name. Never default the source
to NONE. Firmware stdlcd insertion instead selects Expo1 and dynamically maps
channel-order/hardware sources; that different behavior is not inferred here.

Shared block CST capture preserves every original fragment and all other model
bytes, including unknown metadata and UTF-8/CRLF. Only a new default fragment is
added at the captured group end. Displayed row positions shift, not native channel/
input-name/reference IDs. Reject unqualified/missing/flow/ambiguous/BOM originals,
invalid source/target and actual 1 MiB/1..64 candidate limits before history changes.
Immutable originals, rejected redo, undo/redo/reset and explicit pending/root/
profile/source/busy/cancel/stale/read guards remain authoritative.
The separate exclusive browser draft never emits a partial old-origin plan that
silently omits a new line.

**Source-certified complete insertion projection implemented.**
`plan()` retains defensive exact-original bytes and a frozen canonical final
channel/source insertion list independent of history. Pure `project(plan)` retains
all original fragments in order and uses the existing Companion-default factory
to rebuild only new lines at captured group ends, preserving same-channel source
order. Reject stale certificates, invalid list/count/channel/source/order/context
and actual UTF-8 limits. Complete plans reproduce the whole RAM model and survive
reset/discarded redo; empty plans reproduce exact originals without history mutation.
No replacement bytes, overrides, new channels or reference renumbering.
Existing scalar/line/curve and NativeEdit ownership remain unchanged.

**Bounded source-bound offline output and reversible RAM collection implemented.**
Fresh source capture and complete projection preserve names/numbered filenames
and hash original/output bytes. Native output is one model YAML; genuine captured
Companion output reuses archive qualification/finalization, retains exact original
archive bytes on no-op and every unedited member on edits. Separate complete-plan/
offline review, prepare-before-download and pending/source/profile/plan/revision/
busy/cancel/stale guards remain authoritative; saving is unconfirmed and the
draft remains unsaved. Collection mode is exclusive, emits only an independently
reviewed complete plan to validated current-model source reconstruction, and
preserves earlier commands, slots/active selection, radio data and notes/assets.
Undo/redo/reset are reversible; rejected/cancelled/no-op commands preserve history/
redo. No mixed scalar/line/curve/insertion session, new notes editing/bundle,
replacement data or source/radio release. Focused domain/output/ETX/collection/UI
and browser workflows cover complete output and preservation.

`inputs:insertions:fixtures` generates eight fingerprint-derived native/Companion
baseline/first-channel/last-channel/restored TEST-ONLY YAML/ETX cases after browser
tests. The shared builder requires every source-certified plan and public output
to reconstruct its complete RAM snapshot through a fresh original-bound draft.
Original fields and radio bytes are retained; never deploy them.
The preparatory `inputs:insertions:compare` now shares one fresh fingerprinted-corpus/
actual RAM insertion case builder and unchanged whole-model/ordered Inputs comparator.
Shared private I/O reads only eight named regular outside-repository YAMLs, capped
at 1 MiB with symlink containment and before/after file/namespace checks.
Generated files/expected.json are never authority; no scans/network/writes/
defaults/repairs. Native cases may match strictly or only the complete corresponding
Companion form under `pocket-2.12.4-input-insertions-paired-corpus-v1`, bound by
literal independent kind-pair model SHA-256 pins and exactly the same ten
non-Inputs metadata differences. Changed new/retained lines/defaults, count/order,
input names/references, partial combinations or unrelated data fail.
Data equality cannot authenticate origin or confirm displayed behavior; copied
synthetic cases can pass. All eight insertion cases now passed operator-confirmed
Companion 2.12.4 opening/display checks and actual private model reexport comparison:
native four via the complete pinned paired-corpus policy, Companion four strictly.
This evidence is limited to the named pairs and does not authenticate origin or
qualify broader insertion/hardware behavior. Separate insertion output/collection
ownership is limited to exact-source/final-channel-source projection, not broader
editing or hardware release; comparison alone does not grant ownership.
Existing scalar/line/curve APIs and all 72 prior YAML/ETX payloads
remain unchanged; source/radio writes, custom points/graphs and reference mapping
remain blocked.

Broader insertion/channel-reference/custom-curve coverage and
full C02 remain unfinished; R04 public writes remain blocked. See README for
commands, qualification candidate locations and exact scope.

## C03. Add Mixes editing

**Priority:** P2. **Depends on:** C01, C02.

**Implemented C03 (qualified Pocket / v2.12.4 existing-record scope):** A separate RAM-only
`modelMixes.ts` / `ModelMixesPanel.vue` mode admits six existing native
`mixData` fields: source, weight/offset, switch, nine-bit flight-mode mask and
ADD/MUL/REPL multiplex. Reuse qualified F04 codecs and ModelDraft's immutable
scalar patches/history; literal percent bounds are +/-500. Require explicit
Pocket v2.12.4 context, bounded 1..64 mappings, captured canonical output
channels and qualified non-NONE source context, without defaults or repairs.
Retain every captured channel/order/timing/trim/curve/name/unknown byte.
Atomic pending validation, no-op/revert spelling, bounded undo/redo/reset and
exclusive root/profile/model/source/busy/cancel/stale guards are covered by
focused tests and a Chromium/Firefox/WebKit workflow. Only complete source-bound
plans have separately reviewed model/Companion output and RAM collection commits.
Older scalar/Inputs ownership is unchanged; reference updates and source/radio
writes remain disabled, with no graph or firmware simulation claimed.
The qualified ordered-line/trim/timing workbench and complete-plan boundary are below.

**Test-only qualification preparation:** `mixes:fixtures` produces ten
fingerprint-derived native/Companion baseline/source-rates/conditions/MUL/REPL
YAML/minimal ETX cases in ignored `test-results/c03-mixes`, with independent
original-scalar-span checks and unchanged radio bytes. `mixes:compare` reads
only ten exact named regular model reexports from an explicitly supplied private
outside-repository directory, using fresh in-memory complete-model typed
expectations and existing bounded I/O. A comparison-only
`pocket-2.12.4-mixes-paired-corpus-v1` exception admits only each native case's
strict expected model or complete corresponding Companion model, guarded by
literal independently derived byte-fingerprint pairs. Partial metadata, wrong
cases and changed fields/channels/order/count/unowned data still fail; no fields
are ignored or private files modified. All ten actual named reexports pass
(native five via the pinned policy, Companion five strictly).
The operator separately confirmed Companion 2.12.4 opening and field-display
checks for all ten cases: source/rates, switch/disabled modes and ADD/MUL/REPL,
with unchanged channels/order, trim, timing, curves and names. This evidence
applies only to the named snapshots, not broader mixing behavior or hardware.
Copied generated cases cannot authenticate origin or grant output/collection
ownership. These are synthetic test archives,
never public export or radio-deployment artifacts. See README for commands,
single-test invocation and the ten-case operator workflow.

**Source-certified foundation:** `MixPlan` binds exact original bytes to all final
existing six-field edits in canonical line/field order. `plan/project` must
reproduce the complete RAM model despite discarded history/reset; projection is
pure, validates source/count/order/context/field/value/native-size bounds and
preserves every unowned byte. Test tooling requires all ten projections and public
native output to equal their complete qualified snapshots. No replacement bytes
or source/radio ownership is accepted.

**Reviewed offline output and reversible RAM collection:** `modelMixExport.ts`
reconstructs the complete source-bound plan through existing capture, numbered
filename, profile, name, size, hash and cancellation guards. Genuine ETX output
reuses archive provenance/admission/finalization, retaining whole-archive no-op
and all unedited members. `modelLifecycle.editMixes` validates against the
current model and preserves prior commands, slots/active selection, radio data,
notes/assets and no-op/rejected/cancelled redo history.
`MixExportPanel.vue` reviews every final field plus the offline destination,
separates preparation/download and invalidates on pending/source/profile/plan/
revision changes. Collection mode hides standalone output and independently
reviews the complete plan before commit. Busy/cancel/stale/unmount/root guards
and unsaved-state notices remain authoritative; no notes bundle, mixed editor,
structural/reference/source-radio or hardware release. Focused native/ETX/
collection/UI tests and three-browser workflows cover this boundary.
The complete workbench boundary below adds the remaining C03 operations.

**Remaining operations implemented in isolated RAM:** The exclusive
`modelMixWorkbench.ts` / `ModelMixWorkbenchPanel.vue` browser mode edits existing
trim and complete delay/speed groups, and copies/moves/deletes channel-assigned
ordered lines. Pinned Companion semantics: trim0 Yes/1 No; precision0 0.1s/tick,
precision1 0.01s/tick; both directions raw0..250, without automatic rescaling.
Missing/unsupported groups stay read-only. Exact original block fragments and
owned scalar spans preserve names/comments/CRLF/unknown metadata and restore
original spelling on revert. Duplicate after source; up/down swaps within a
channel or changes the destination by one across a boundary. Explicit copy/move
to native0..31 appends to the target group. Deletion may leave an empty explicit
sequence; references are never renumbered and no blank/default line is inserted.
Require already nondecreasing captured destinations, qualified active sources,
64-line/actual UTF-8 1MiB preflight and complete native boundary reinspection.
Atomic commands, bounded100 history, failed/no-op redo, exact reset and
pending/review/root/profile/model/close/busy/cancel/stale guards have focused
domain/UI and Chromium/Firefox/WebKit coverage.

**Remaining-operation qualification:** New
`mixes:workbench:fixtures` / `mixes:workbench:compare` commands produce and compare
26 named test-only cases in ignored `test-results/c03-mixes-workbench`.
Fingerprint-checked public native/Companion sources seed distinct ADD/MUL/REPL
lines; independent seed scalar-byte and complete-model semantic oracles cover
trim, coarse/fine timing, both multiplex orders, copies, boundary/CH32 movement,
single/all deletion and unchanged other data/radio members. Comparison rebuilds
fresh expectations, reads only explicitly supplied outside-repository named
bounded private files and checks complete models; native cases may use only the
complete corresponding pinned-fixture Companion form. Generated/copy tests do
not authenticate origin. All 26 actual reexports pass with corrected exact names:
native13 match complete pinned counterparts (one empty-key omission), Companion12
strictly and one empty-key omission. The operator confirmed all 26 Companion2.12.4
opening/display/order checks. Pinned serializer1084-1088 writes only nonempty
MixData records, explaining the two omitted empty keys. The qualified six-field
writer remains unchanged. No firmware mixing or hardware qualification is claimed. README documents exact
commands, single tests, case names and the offline operator workflow.

**Independent source-certified RAM prerequisite complete:** Workbench
`plan/project` binds exact original bytes to the complete final origin/channel
list and changed existing trim/timing values, never replacement model bytes or
transient command IDs. Pure projection uses the same owned-field validators,
immutable fragments and complete native/count/size/order boundaries. It must
reproduce the entire RAM model despite bounded/discarded history, reset and redo
replacement, including explicit empty deletion plans and exact original spelling
on no-op/revert. Stale, sparse, unowned, unsupported-group and invalid-value plans
fail atomically. Every new26case fixture requires fresh-source whole-plan
projection equality. This RAM certificate grants no output/collection or
Companion qualification by itself; actual evidence is separately recorded above.

**Complete source-bound output and collection implemented:** The workbench export
wrapper projects the entire final origin/channel/trim/timing plan through existing
capture, filename/name, profile, size, hashing and cancellation guards. Every
public native case equals its complete RAM snapshot. Genuine ETX output shares
provenance/admission/finalization, with whole-archive no-op and every unedited member
exact. `modelLifecycle.editMixWorkbench` reconstructs against the current model,
preserving prior frames, slots/active model, radio/notes/assets and rejected/no-op
redo. Shared `MixExportPanel` distinguishes full-line and six-field plans without
widening either writer, independently reviews all final values and offline
destination, and invalidates output on pending/source/profile/plan/revision changes.
The exclusive collection leaf hides standalone output and requires its own complete
plan review. Preparation/download, busy/cancel/stale/unmount/root dirty guards remain
authoritative. Domain/UI and Chromium/Firefox/WebKit workflows cover native, genuine
ETX, empty deletion and reversible collection output. Source/radio writes,
reference updates, default insertion, mixed leaf sessions and simulation stay closed.

**Verification record:** All 26 remaining-operation reexports pass with separate
operator-confirmed Companion display/order checks. The complete unit suite passes
(791 tests); affected Models/Mixes/Companion/lifecycle workflows pass in Chromium,
Firefox and WebKit (89 passes, four existing unsupported skips). All five older
Inputs generators were refreshed after browser cleanup and all 72 YAML/ETX
payload fingerprints match the retained baseline exactly. Public native output
equals all 26 workbench RAM cases. No radio-write or hardware qualification is implied.

**Empty Mixes serialization:** `compareEmptyMixesQualification` allows only
an expected empty sequence and a returned omitted key, bounded to 1 MiB,
followed by strict complete-model qualification. The CLI invokes it only for
the exact delete-all case and mixData missing-key mismatch. Nonempty/missing
expected collections, null/map replacements, wrong cases and unrelated changes
fail. Neither the general comparator nor application writer gates are widened.

**Work:** Edit channel-assigned ordered mixes, sources, weights/offsets, trims,
switches, modes, multiplex behavior, delays and speeds.

**Acceptance/tests:** Add/multiply/replace order and copy/move/delete semantics
are covered by fixture/oracle cases. A simplified graph is not represented as
complete firmware simulation. [S4, S9]

## C04. Add Outputs editing

**Priority:** P2. **Depends on:** C01, C03.

**Source-qualified RAM prerequisite implemented:** Independent Companion and
Pocket-radio oracles at def35ad establish sparse `limitData` indices0..31,
eight scalar fields, shifted endpoint percentages, fixed subtrim/absolute-center
scales, four-byte names and explicit source-qualified omitted-row materialization.
The typed contract keeps generic NativeEdit ownership unchanged and rejects
unsupported/incomplete/flow/null/GVar/nonzero-curve contexts rather than
normalizing them. Distinct channel changes and the global Extended flag form
one reviewed atomic command; disabling rejects missing explicit corrections
instead of clamping unrelated channels. This deliberately stronger policy
differs from Pocket's flag-only toggle and Companion clamping. No invented
subtrim-between-endpoints constraint is imposed.

Exclusive RAM UI, bounded exact undo/redo/reset, source-bound complete-plan
projection, root/collection-leaf discard guards and independent test-only
qualification tooling are implemented. Complete plans include every final
changed/materialized row and global flag, not retained command labels.
The new `outputs:fixtures` / `outputs:compare` commands prepare/read exact named
whole-model cases; final generation follows browser cleanup. No generic empty
Output or metadata-normalization exception is authorized.

Genuine Companion models without a final newline use a qualified root-entry
boundary for explicit insertion; original tail bytes/comments/EOF remain exact.
The 16 new test-only cases are persisted after browser cleanup. Focused tests
pass141; affected Chromium/Firefox/WebKit workflows pass101 with four existing
unsupported skips, including all12Outputs cases. Types/build and full lint/
formatting checks pass.
No significant correctness issues were found in the scoped read-only review.

**Actual qualification complete for the RAM prerequisite:** The operator
confirmed all16Pocket Companion2.12.4 opening/display checks. All16actual
reexports now match after two operator-corrected filenames: eight native cases
through their complete pinned Companion counterparts and eight Companion cases
strictly. No private scans/renames/substitutions or general normalization
exception was introduced.

**Qualified source-bound integration complete:** Separate native/genuine ETX
Outputs adapters reconstruct the complete exact-source plan through existing
capture/name/filename/hash/cancellation and genuine archive-provenance guards.
Whole-archive no-op and every unedited model/radio/notes/assets/directory remain
exact; ZIP metadata can change. Parent native/archive/export tests pass52.
All16fresh qualification cases now check public native output equals the entire
RAM snapshot before generation/comparison, using independent seeds and complete
plans. This does not authenticate origin or grant broader ownership.

The separately reviewed output UI and reversible `modelLifecycle.editOutputs`
command use current-model byte reconstruction, earlier
frame/slot/identity/active/radio/asset preservation and authoritative root/
pending/busy/cancel/stale/unmount guards. No replacement model blob or partial
history is accepted. All225focused tests and the full863-test unit suite pass;
affected Chromium/Firefox/WebKit workflows pass107 with four existing unsupported
skips, including all18Outputs cases. Types/lint/format/build pass and scoped
read-only review found no significant issues. Final16test-only packets were
regenerated after browser cleanup; all16actual reexports still match and every
public native output equals the complete fresh RAM case.

C04 is implemented for this qualified numeric/None-curve Pocket scope, not other
profiles, nonzero/custom curves, GVars or firmware/hardware/source-radio release.
Synthetic cases alone are not actual proof.
Nonzero custom curve contexts and GVar editing remain unqualified; C05 objects,
simulation, tuning/calibration, source/radio writes and hardware release stay closed.

**Work:** Edit names, limits, direction, subtrim, curves, centers and supported
extended-limit behavior with visible units and constraints.

**Acceptance/tests:** Native scaling and boundary cases round-trip without
changing unrelated channels. Flight-critical edits require additional qualified
test cases before becoming eligible for live apply. No automatic tuning or
calibration. [S4, S9]

## C05. Add Curves and Global Variables

**Priority:** P2. **Depends on:** C01, C02, C03.

**Work:** Edit supported curve types/points and global-variable values/references.
Update dependent references when changing reusable objects.

**Acceptance/tests:** Point ordering, ranges and inherited/reference values follow
firmware semantics. Unsupported variants stay read-only instead of being
normalized to an invented default. [S9]

## C06. Add Flight/Drive Modes and Heli settings

**Priority:** P2. **Depends on:** C05.

**Work:** Add capability-dependent mode switches, trim inheritance, fades, global
variable relationships and heli settings only where supported.

**Acceptance/tests:** Mode-specific values and references survive reordering and
edits. Heli UI is absent/disabled for unsupported profiles. [S9]

## C07. Add Logical Switches and Special Functions

**Priority:** P2. **Depends on:** C01, C06, E04.

**Work:** Support function-specific arguments, activation, timing and references,
including timer/audio/logging functions.

**Acceptance/tests:** Native function IDs and argument types are validated.
Dangling references are surfaced; latch/edge behavior is checked against firmware
oracles rather than generic assumptions. Imported functions never execute in
the browser. [S9]

## C08. Add RF/module, failsafe and trainer configuration

**Priority:** P2. **Depends on:** C01, C04, R04.

**Work:** Add explicitly supported internal/external module settings, channel
ranges, model-match identifiers, failsafes and trainer configuration.

**Acceptance/tests:** Hardware/RF variants drive available options. Unsupported
protocols and missing target information block writes. No automatic binding,
power changes or receiver flashing; each newly writable area is qualified. [S4, S9]

## A01. Add radio preferences and app radio profiles

**Priority:** P2. **Depends on:** R03, C01.

**Work:** Edit supported radio preferences and distinguish them from app-side
profiles and hardware calibration. Use explicit consent for retained local
profile data.

**Acceptance/tests:** Changing a profile does not convert/rewrite loaded files.
Calibration remains protected; preference defaults do not silently alter existing
models. [S6, S9]

**Implemented for the bounded supported preference/profile subset.** A separate
Radio preferences view qualifies a complete captured exact `RADIO/radio.yml`
under explicit Pocket ELRS/v2.12.4 context, native CRC and protected-context
checks. Only existing speaker volume (-12..11 native) can change in RAM via
immutable scalar/CRC reconstruction. Calibration/hardware/registration, active
references, unknown/unowned bytes and all models remain exact. Bounded history,
reset, dirty/source/context/navigation/busy/cancel guards and unchanged original
downloads are provided; no native preference export or radio apply.

Separate app profiles contain only UUID, 1..40-character alias, supported format
context and optional volume default. Selection/editing never changes file data,
editor context or qualification; an explicit separate action may copy a matching
default into pending preference text for later validation. Retention uses
explicit session consent plus load/save/delete, at most 20 profiles/16 KiB and
strict bounded version-1 JSON. No automatic storage access, autosave, personal
radio identifiers, calibration, paths or handles are retained. Corrupt/unknown
schema, denied/quota/conflict/readback errors are explicit, not reset or fallback.
Consent withdrawal releases RAM profiles without storage access/deletion.

Unit/UI and Chromium/Firefox/WebKit checks cover byte/CRC protection, bounds/
history, schema/consent/error policies, actual persistence across reload,
profile-no-conversion/default separation and root guards. See README for
commands, browser-origin/storage-loss limitations and the independent profile
delete action. Broader preference coverage and public R04 writes remain gated.

## A02. Add telemetry configuration and local log viewing

**Priority:** P2. **Depends on:** E01, C07.

**Work:** Add supported sensor IDs, types, formulas, units and references; inspect
CSV logs locally with bounded parsing and clear source metadata.

**Acceptance/tests:** Sensor dependencies and scaling survive round-trip.
Malformed/large logs remain manageable; no implicit live telemetry transport,
cloud upload or execution of imported spreadsheet/text content.

## A03. Add display and associated asset management

**Priority:** P2. **Depends on:** E04, A02.

**Work:** Configure supported monochrome display pages and manage model images,
notes, sound references and scripts as files. Expand color widgets only through
qualified X01 profiles.

**Acceptance/tests:** Display/asset constraints come from the target, not a single
manual example. Missing assets and rename conflicts are visible. Lua is opaque
content, not code executed by the app. [S2, S9]

## A04. Investigate firmware-backed simulation

**Priority:** P2. **Depends on:** F04, E03, C03.

**Work:** Assess a browser worker/WASM integration for the matching firmware,
using Companion's simulator interfaces as behavioral references. Start with a
bounded supported model/control subset.

**Acceptance/tests:** Demonstrate input/switch-to-channel parity and lifecycle
cleanup before promising simulation. Native Qt/WAMR hosting is not assumed to
drop into a browser. No simulated outputs are transmitted to real hardware. [S11]

## A05. Add compare, print/export and guided model creation

**Priority:** P2. **Depends on:** E05, E06, C04, A04.

**Work:** Provide semantic model comparison, printable summaries and guided
creation from verified templates, while preserving unknown data.

**Acceptance/tests:** Reports reflect stored units/references accurately.
Templates produce firmware-valid reviewed models and expose unsupported areas;
they do not hide RF/failsafe choices behind guessed defaults. [S9]

[Backlog index](../IMPLEMENTATION_TASKS.md) | [Shared guidance](OVERVIEW.md) | [Research references](REFERENCES.md)
