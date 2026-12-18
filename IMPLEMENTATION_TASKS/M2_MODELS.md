# M2: model browsing and small offline edits

## E01. Add a read-only model browser

**Priority:** P1. **Depends on:** F03, F04.

**Work:** List models with distinct filenames, slots/IDs, names, active-model
references and capability-dependent labels. Show setup, timer, input, mix,
output and RF summaries without changing data.

**Acceptance/tests:** Slot gaps, duplicate names, missing metadata, invalid models
and unknown fields are visible. Unsupported profiles cannot enter edit mode.
No selected file is silently assigned the current app's board profile. [S2, S6]

**Progress:** Read-only browsing lists captured native YAML candidates separately
from opaque archives, preserving invalid/unsupported/unreadable/oversized rows.
Filename indices, saved names, module/receiver IDs and labels are distinct;
duplicate names/indices, filename gaps and missing metadata are visible without
renumbering or declaring empty radio slots. An unknown-by-default format context
can explicitly select Pocket for the pinned subset and saved numbered active
reference; conflicting filename declarations never override Pocket numbering.
Setup/timer/input/mix/output/RF summaries and bounded raw scalar views retain
unknown fields, with explicit display truncation and structural-safety guards.
Labels/list files remain raw capability-dependent metadata. Unit and browser
coverage exercise identity boundaries, invalid/unsupported data, pagination and
replacement lifecycle. Captured originals remain read-only; E02 adds separate
RAM drafts. No conversion, source writes or model export is enabled. E01 is
independent of B04's offline restoration workflow.

## E02. Add reversible draft editing, validation and change review

**Priority:** P1. **Depends on:** E01.

**Work:** Maintain an immutable original and an editable draft, dirty state,
undo/redo, reset and a semantic plus file-level change review. Separate export
from radio apply; undoing an editor change must not imply undoing a hardware write.

**Acceptance/tests:** Cancel/reset leaves original files unchanged. Navigation
warns about unsaved edits. Invalid commands cannot reach export; edit operations
are covered independently from rendering.

**Progress:** A model-only verification draft engine keeps immutable original
bytes and validated existing-scalar commands, with undo/redo/reset, dirty state,
typed semantic changes and file byte-span/size review. Rebuilding candidates
from the original preserves unrelated data and restores original scalar spelling
on semantic reversion. Invalid commands are atomic; no-op/rejected commands
retain redo. The initial UI exposes only Pocket-qualified model names, in RAM.
The explicitly approved 100-step undo history reports dropped oldest steps;
reset always restores the original and clears history.

Unapplied/invalid text counts as unsaved. Model/profile/tab/source/draft/workspace
changes get an explicit keep/discard review; source permission selection waits
for the confirmation click's fresh activation. Browser close/reload warnings
are best-effort, never persistence/recovery claims. Originals, inventory,
downloads and backups remain unchanged. Unit/component coverage exercises
commands, history, byte preservation, invalid input, cancellation/stale reads,
qualification and discard boundaries. Browser coverage checks the RAM workflow,
unchanged original downloads, real Chromium reload prompts and delayed
confirmation/picker activation. E03 adds separate reviewed name-only downloads;
drafts remain RAM-only and no source/radio writes are enabled.

## E03. Deliver the first model-name edit/export slice

**Priority:** P1. **Depends on:** E02.

**Work:** Edit a model name using target-specific character/byte limits and export
the supported native model file. Preserve filename/slot, RF settings and all
unrelated data. Detect name-associated notes and warn about associations needing
review until E04 manages them.

The RAM-only name input exists in E02; native-file export and associated-notes
review remain this milestone's work.

**Acceptance/tests:** The exported model opens in matching Companion and the
pinned radio fixture path. No-op export retains original bytes; over-limit names
fail validation instead of truncating silently. [S4, S9-S10]

**Progress:** The restricted core accepts explicit Pocket
v2.12.4 model bytes and changes only the existing name scalar. It preserves the
captured two-digit filename/index, RF/unknown data, comments and line endings;
no-op output is byte-identical. Captured metadata, profile, structure, names,
bounds and original/output SHA-256 are checked without trusting arbitrary draft
output. Raw YAML preparation and browser download are separate, with notes and
new-offline-folder acknowledgements; saving remains unconfirmed and dirty state
is not cleared. Edits/revision/source/profile/acknowledgement changes invalidate
prepared output. Cancellation, stale results and errors publish no partial file,
with shared operation busy gating.

Read-only notes review follows pinned underscore/literal-space candidates,
conservative aliases, empty/uncaptured/directory distinctions and selected-file/
incomplete-tree uncertainty. Existing new-name notes warn about other ownership;
no note is read, executed, moved, renamed or overwritten. Unit and browser
coverage exercise original/no-op bytes, invalid names, scalar-only edits, bounds,
metadata/profile failures, hashes/cancellation, review lifecycle and actual
cross-engine downloaded bytes. A test-only helper generates unchanged-path
raw models and Companion wrappers from reviewed fixtures, with a ten-character
name and outside-repository typed-field reexport comparison. Both origins opened
in Companion 2.12.4 without warnings, showed exactly `TenChars10`, and passed
the name/existing-qualified-typed-field reexport comparison. No source/radio
writes, production `.etx` export or hardware compatibility claim is added.

## E04. Add timers and model notes/checklists

**Priority:** P1. **Depends on:** E03.

**Work:** Edit supported timer names, modes, start values, triggers, persistence
and announcements with explicit units/capabilities. Add plain-text model notes
and reviewed rename associations; distinguish missing from empty notes.

**Acceptance/tests:** Timer edge cases and references round-trip correctly.
Renaming cannot overwrite another model's notes. Imported notes are not executed,
and unedited timer/RF sections remain intact. [S2, S4, S9]

**Progress:** Existing Pocket timer scalars have explicit native units/mappings,
atomic pending name/timer validation, three-character names, switch guards and
separate saved-runtime preservation. No absent field/timer is inserted.
New start edits use 0..32399 seconds; existing codec support through 86399 remains
unchanged. Modes/announcements never silently reset sibling fields.

Plain-text notes distinguish missing/empty, require explicit captured-source
selection, preserve supported UTF-8/no-op/LF/CRLF bytes, and reject oversized
(2048-byte reader cap), BOM/control/mixed-EOL or invalid encodings without
truncation/conversion. Unsupported originals remain downloadable. Separate
bounded undo/reset and all unapplied notes feed shared dirty/busy/navigation
guards. Imported text/HTML/escapes are never executed.

The retained model-only path and separate reviewed two-file ZIP reconstruct
only source-based name/timer edits plus explicitly selected/applied notes.
New-name copy-out associations preserve originals and block known target/case/
Unicode collisions; no move/delete/merge/overwrite or ownership inference.
Output/acknowledgements invalidate with model/notes/context changes; downloads
never confirm saving or clear dirty state. This is not a full SD backup,
Configurator backup, production Companion document or radio apply.

Unit/UI/browser coverage and `timers:notes:fixtures` / `timers:notes:compare`
exercise reversible commands, preservation, source/collision guards, bounded
text, stale/error/cancellation and real downloaded ZIP members. Matching
Companion 2.12.4 opened all four native/Companion-origin baseline/edited cases
without warnings and displayed the expected timers and notes. All four actual
model reexports passed typed-field and saved-runtime comparison. This qualifies
the tested subset only, not whole-model equivalence or radio writes.

## E05. Add native Companion `.etx` interchange

**Priority:** P1. **Depends on:** F04, B03, E01.

**Work:** Add a native ZIP-tree adapter for supported `.etx` documents and export
the release-compatible layout. Keep it distinct from Configurator backup
archives; inventory actual contents rather than assume all assets are included.

**Acceptance/tests:** Matching Companion can open exported documents. Unknown
members are retained where compatible, and malformed or mixed-version archives
cannot be written. No Configurator manifest is injected into native documents.
Legacy `.otx`/EEPROM conversion belongs to X02. [S5-S6]

**Implemented and qualified:** The dedicated native selector
retains captured originals and leaves ordinary archives opaque. A private
in-session provenance token gates export; an asserted archive flag or copied
workspace does not. Explicit Pocket ELRS/v2.12.4 context, one checked radio file
and qualified existing numbered models are required for the whole document.
Mixed/malformed/ambiguous/unsupported native data blocks editing/export.

The separate ZIP adapter supports unencrypted stored/deflate ZIP32, with full
central/local/layout/path/attribute/descriptor/CRC checks and bounded native
streaming expansion. Limits are 64 MiB input/output, 128 MiB expanded total,
64 MiB/member, 20,000 members and 8 MiB central metadata; known YAML/notes retain
their 1 MiB/2048-byte caps. ZIP64, extra fields, unsafe paths, aliases, links,
overlaps and hidden data remain unsupported. B03's stricter stored-only
manifest/payload reader is unchanged.

Native export reconstructs only existing E04 name/timer and qualified C02 Inputs commands and reviewed
notes from verified original members. A no-op retains the complete original
archive; edited stored output may change ZIP metadata/compression but preserves
all unedited member bytes. Notes copy-out uses Companion's lowercase lookup,
retains old originals and blocks aliases/overwrites. No Configurator manifest,
model lifecycle operation, SD-coverage claim or source/radio write is added.
Prepared/downloaded output stays RAM-only/unconfirmed and never clears dirty state.

Focused domain/UI tests and all three browser engines cover native no-op/edited
downloads, model/timer/notes output, unknown/radio bytes, mixed/malformed context,
limits, provenance, cancellation/stale results and dirty guards.
`companion:fixtures` generates four test-only stored/deflated no-op/edited
documents using the actual E05 core. Generate after smoke tests. All four
cases passed human Companion 2.12.4 opening without warnings, matching
name/timer/notes display and actual outside-repository full-document reexport
comparison via `companion:compare`. This qualifies the tested subset only,
not whole-model or hardware equivalence. Repeat that qualification when
changing the boundary; never substitute generated expected data for actual
reexports or deploy synthetic fixtures to a radio.

## E06. Add model lifecycle and label/slot management

**Priority:** P1. **Depends on:** E02, E05.

**Work:** Support create-from-verified-defaults, duplicate, copy/import, move,
delete and labels where available. Track references and active-model changes
across native files. Keep deletion reversible until export/apply.

**Acceptance/tests:** Active references never point to missing models. Slot limits,
filename collisions and label ordering are validated. Duplication surfaces
receiver/model-match ID conflicts; it never auto-binds or silently changes RF
identity. [S2, S6, S9]

**Implemented and qualified with matching Companion for the tested offline subset.**
The separate Model lifecycle view accepts genuine in-session native ETX only,
explicit Pocket ELRS/v2.12.4 context and valid existing active membership.
Its immutable engine supports the numbered Pocket **60 slots 0..59**, verified
default creation, duplicate, qualified selected-model import/copy, move to an
empty slot, reversible model-membership deletion and explicit active selection.
No Pocket labels/color organization, swaps, overwrites, automatic ID changes,
legacy conversion, loose-folder ETX creation or source/radio writes.

The new default is the exact de-identified 3402-byte actual Companion 2.12.4
Add model/cancelled-wizard capture (SHA-256
`0565be6bfb85f4fb7f7374defdc7eead69c82052a330b0ec9943152937a99ee5`).
It has four AETR inputs/mixes, omits serialized RF/modules/receiver IDs and
requires qualified `templateSetup: 21` for creation. No Trainer fallback or
RF defaults are invented. Copied IDs remain unchanged and require
potential-conflict/unknown-protocol review. Native imports are captured,
bounded to 1 MiB and previewed before review.

Moving the active model follows identity; active deletion requires an explicit
existing replacement and last-model deletion is blocked. Only numeric
`currModel` and its CRC are patched in radio bytes; all other radio data stays
exact. Notes/opaque assets are retained, optional reviewed notes copies are
collision-safe, and deletion infers no notes ownership. Existing E04 editors
commit name/timers/qualified Inputs/notes as one collection command without independent export.
100-step history, rejected/no-op branch retention, baseline reset, pending-text
root guards and scoped leaf discard keep collection changes reversible.
Separate reviewed native generation/download retains exact final inventory
no-ops, unedited member bytes and empty directories under E05 bounds; it never
clears dirty state or confirms saving.

Focused domain/UI/browser checks cover slots/default provenance, RF warnings,
active references, notes collisions/retention, immutable history, narrow radio
patching, root guards, cancellation and native downloads. `lifecycle:fixtures`
generates five actual engine cases after smoke tests. All five passed human
Companion 2.12.4 opening without warnings, matching slot/active/name/default/
timer/notes display and outside-repository full-document reexport comparison via
`lifecycle:compare`. Repeat this qualification when changing the boundary;
never substitute generated expectations for actual reexports or deploy synthetic
calibration. This is not radio-write or general model/hardware qualification.

[Backlog index](../IMPLEMENTATION_TASKS.md) | [Shared guidance](OVERVIEW.md) | [Research references](REFERENCES.md)
