# M1: first useful backup and offline restore

## B01. Add backup scope selection and complete inventory

**Priority:** P0. **Depends on:** F01, F03.

**Work:** Offer clearly labeled full-SD and configuration-only scopes. Inventory
files, empty directories, sizes and exclusions before export. Show source-profile
confidence and warn that installed firmware is not captured.

**Acceptance/tests:** Custom files and unreadable files cannot silently disappear
from a claimed full backup. Configuration exclusions are visible. Prevent
overwriting known source files with the output; warn that the backup must be
retained away from the radio/source tree. [S2-S3]

**Progress:** Full-directory scope retains every raw entry. Configuration scope
includes all `RADIO/` and `MODELS/` content plus the two declared root SD-pack
metadata files; every exclusion remains visible in a filtered/paginated inventory.
Sizes, empty directories and uncaptured bytes are shown. Incomplete captures
block review in both scopes; individual files/opaque archives cannot qualify as
directory backups. Profile confidence distinguishes file declarations, an
explicit Pocket subset/checksum match, mismatch and unknown content without
identifying hardware, validating models or altering bytes. Proposed archive names
are checked against all recorded source names, with an outside-source retention
acknowledgement. Browser downloads cannot confirm the final output location.
Unit/component and browser workflows cover scope membership, incomplete data,
profile confidence, naming and review-state lifecycle. B02 adds archive generation
and download without enabling source writes or claiming confirmed browser saves.

## B02. Export a lossless, versioned backup archive

**Priority:** P0. **Depends on:** B01.

**Work:** Implement archive/manifest serialization with original relative paths,
file sizes and SHA-256 digests. Keep manifest and payload namespaces distinct.
Evaluate streaming and finite resource limits rather than assuming every SD card
fits in browser memory.

**Acceptance/tests:** Reopening verifies every payload digest, including empty and
binary files. Unknown files and directories survive. Cancellation/download
failure is not reported as a retained backup; distinguish archive generation
from confirmed persistence. Digests provide integrity, not authenticity.

**Progress:** Version-1 ZIP export uses `manifest.json` and `payload/` with original
bytes/paths, explicit directory records and SHA-256 per file. Scope, exclusions,
capture provenance and unverified source-profile confidence are retained.
Pinned `fflate` is now a runtime dependency; stored entries avoid compression
buffers and output is collected incrementally as blobs. Generation hashes one
captured file at a time with cancellation/progress and finite entry, payload,
path, manifest and output limits. Raw and generated data still coexist in RAM;
there is no disk-streaming or automatic save. A separate browser download action
reports only a request, with filename guards and outside-source retention advice.
Choice/source changes release generated output. Unit and downloaded-archive
browser checks reopen payloads and independently compare bytes/digests, including
empty/binary files, unknown content and empty directories. User-facing archive
inspection is implemented in B03; offline restore remains B04. No radio/source writes are enabled.

## B03. Inspect backups and preview a restore without writes

**Priority:** P0. **Depends on:** B02.

**Work:** Validate container version, manifest, paths, entries and digests before
presenting scope, source profile and restore inventory. Reject path traversal,
duplicates/case collisions, corrupt/truncated data and unsafe expansion.

**Acceptance/tests:** Inspection never requests write permission. Bad archives
cannot reach the restore stage. Unknown schema/container variants get an explicit
unsupported state; avoid treating any ZIP as a native `.etx` document.

**Progress:** A standalone read-only selector verifies Configurator version-1
stored ZIP32 archives using bounded range reads. It checks central/local layout,
flags, attributes, names, data descriptors, CRC-32 values, schema/scope/tree
consistency and every payload SHA-256 before publishing detached verified blobs.
Traversal, duplicates/case/Unicode aliases, links, overlaps, hidden/unlisted data,
size conflicts and corrupt/truncated archives are rejected. Unknown schema/
container variants and compressed/encrypted/ZIP64/extended ZIPs report
unsupported without expansion. Strict bounded JSON rejects duplicate keys and
excessive depth/nodes. The paginated preview shows included files/directories,
scope, exclusions and archived profile claims without implying authenticity,
hardware identity or model compatibility. Cancellation and replacement discard
partial/stale previews; source selection/export are gated during inspection.
Unit/browser checks cover B02 round trips and malformed archives without requesting
directory/write permission. No destination selection, offline reconstruction or
radio apply is enabled by inspection; B04 adds separate offline restoration actions.

## B04. Restore into a new offline working folder

**Priority:** P0. **Depends on:** B03, F02.

**Work:** Reconstruct verified payloads into an explicitly selected empty working
folder, or export a verified archive for manual extraction on fallback browsers.
Check conflicts before writing and verify completed files by reading them back.

**Acceptance/tests:** The restored tree matches archived bytes and directories.
Existing files are never silently overwritten. Permission loss, disconnect,
cancellation and partial write are surfaced with a recovery report. This is
offline reconstruction, not a hidden radio apply.

**Progress:** Destination-only native access selects an
offline local parent with explicit read/write permission; selection creates
nothing. A separate reviewed action preflights genuine verified payloads,
portable names and conflicts before creating a new UUID-named child. Parents,
original files and empty directories are retained; each file gets size/SHA-256
readback and a final exact tree/identity/digest check. Known existing entries are
never reused. Native browser operations are not atomic/transactional: the
destination must remain unchanged, and no adversarial concurrency guarantee is
claimed. Cancellation, permission loss, disconnection, conflicts and mismatches
leave partial output in place with a paginated/downloadable per-entry report;
writer-abort failures are explicit. Retries use new child names, with no merge,
resume, deletion or automatic cleanup. Timestamps/permissions are not preserved.

The shared write-free fallback prepares a plain ZIP of
only verified original paths/bytes/directories at its root, without adding the
backup container's manifest/payload namespace. Genuine in-session inspection is
required; scope exclusions are respected. Generation is bounded/cancellable,
download is separate and unconfirmed, and the UI requires a distinct name and
new-empty-local-folder acknowledgement. Nonportable extraction names fail without
normalization or data loss. This fallback requests no destination access;
manual extraction and final readback cannot be confirmed by the app.
Native and ZIP scope/finalization were explicitly authorized. Automated native
checks use test-owned memory/Chromium OPFS. The human OS-picker, permission and
explicit-start check passed with the synthetic non-radio demo. Radio apply stays disabled.

[Backlog index](../IMPLEMENTATION_TASKS.md) | [Shared guidance](OVERVIEW.md) | [Research references](REFERENCES.md)
