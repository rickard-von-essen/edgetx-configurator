# M0: foundations

## F01. Pin compatibility profiles and a fixture corpus

**Priority:** P0. **Depends on:** none.

**Work:** Record Pocket ELRS/v2.12.4 board, display, storage schema and RF variants.
Collect clean radio-generated configuration, Companion-generated `.etx`/model
files, representative notes and metadata. Record provenance, source commit,
expected behavior and permission/license to include fixtures; do not commit
personal logs, binding identifiers or private configurations.

**Acceptance/tests:** Normal, empty, invalid, unsupported-version and unknown-field
fixtures are reproducible. Schema version is distinguished from firmware release.
Hardware acquisition is tracked explicitly rather than assumed. [S1, S6-S10]

**Progress:** A [curated corpus](../tests/fixtures/pocket-2.12.4/README.md) records the
profile, provenance, source fingerprints, sanitization and positive/negative
cases. Native checksums and immutable-file digests are automatically checked.
The sanitized Companion baseline and F04 edited candidates were manually loaded
in Companion 2.12.4; their model exports matched the qualified field expectations.
Further field coverage/interchange still requires its own validation.
These test-only settings have synthetic calibration and are not for radio deployment.

## F02. Add local file/directory adapters and capability UX

**Priority:** P0. **Depends on:** none.

**Work:** Add user-initiated file selection/download and optional directory
selection through a small storage interface with an in-memory test adapter.
Start directory access read-only. Feature-detect secure-context/API support,
permissions and cancellation; offer file/ZIP import/export fallbacks.

**Acceptance/tests:** Import/export works without a radio. Permission refusal and
unsupported browsers produce actionable states; no fake connected device or
silent fallback write. Test Chromium directory behavior and fallback workflows
on Firefox/Safari where supported. [S15]

**Progress:** Read-only storage ports, native file/directory adapters, an in-memory
adapter and the Local Files UI are implemented. Unit and cross-browser checks
cover unchanged binary download, read-mode options, unsupported browsers,
permission denial and cancellation. The native OS picker selection/cancellation
was manually confirmed. ZIP/.etx files remain opaque; directory inventory and
actual backup creation are subsequent tasks.

## F03. Introduce a raw workspace and operation navigation

**Priority:** P0. **Depends on:** F02.

**Work:** Represent the selected file tree, original bytes, source metadata,
diagnostics and operation state separately from editable domain data. Add a
workspace entry screen with inventory and backup/restore navigation. Future
archive adapters should produce the same raw workspace shape.

**Acceptance/tests:** Unknown files remain present; invalid content is visible,
not discarded. Opening/closing a workspace does not mutate its source. No
automatic persistent storage of user data or assumed radio identity.

**Progress:** Immutable RAM snapshots retain relative paths, unknown/malformed
files, empty directories, source metadata and diagnostics. Inventory is paginated,
and operation navigation separates inventory, B01 backup review and the
unimplemented restore workflow. User-approved limits are 512 MiB total, 64 MiB/file, 20,000 entries
and 64 nested directory levels. Unreadable/over-budget entries remain visible;
entry/depth caps report unscanned regions and mark the workspace incomplete.
Cancellation preserves the previous workspace. Downloads are detached from
later source changes; content validation/radio identification remain unperformed.

## F04. Prove document-preserving YAML and capability codecs

**Priority:** P0. **Depends on:** F01.

**Work:** Evaluate a TypeScript document/CST-preserving parser and targeted writer
for the pinned native files. Preserve unknown keys and unowned sections; model
source/switch types, enum values, units and board-dependent limits explicitly.
Implement firmware-compatible radio checksum handling from emitted bytes.

**Acceptance/tests:** Untouched files retain identical bytes. Small edited fields
reload with only intended semantic changes, including edge-case strings and
line endings. Unsupported tags/aliases/schema variants remain read-only. Verify
against radio-generated fixtures and matching Companion; if parity cannot be
proven, assess codec reuse/WASM before allowing writes. [S6-S10]

**Progress:** A verification-only TypeScript scalar-range codec and pinned
field/reference rules are implemented with byte-preserving no-op export and
strict CRC handling. User-approved inspection limits are 1 MiB, 50,000 AST
nodes and 64 container levels. Automated fixture/negative/reference checks pass.
The baseline archive opens in Companion 2.12.4; edited candidate archives and
model-field comparisons are available through `npm run codec:fixtures` and
`npm run codec:compare`. Both edited candidate archives were checked in
Companion 2.12.4, and both exported models passed comparison. The displayed
`I2:Ele`/`SB-` and literal-weight checkbox state match native `I1`/`SB1` and
numeric weight 75. F04 is complete for this tested scalar subset.
No editing UI, whole-model conversion or source/radio writes are enabled.

[Backlog index](../IMPLEMENTATION_TASKS.md) | [Shared guidance](OVERVIEW.md) | [Research references](REFERENCES.md)
