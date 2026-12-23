# EdgeTX Configurator

This repository will hold the new web based Configurator for [EdgeTX](https://github.com/EdgeTX/edgetx)
to replace the [EdgeTX companion](https://github.com/EdgeTX/edgetx/tree/main/companion) and
[EdgeTX Buddy](https://github.com/EdgeTX/buddy).

The application follows the technology stack of the new [Betaflight Configurator](https://github.com/betaflight/betaflight-configurator).

The repository currently provides an application shell, read-only local file
and directory access, RAM-only raw workspaces, backup scope/inventory review,
ZIP export, verified read-only restore previews, new-folder offline restoration
and manual-extraction output, read-only model browsing, reversible RAM-only
model/timer drafts, typed Pocket reference inspection and timer-trigger pickers,
bounded read-only Inputs reference inventory and affected-location inspection,
an existing-line Inputs RAM editor with scoped reviewed offline export,
a separate same-channel Inputs-line draft with reviewed YAML/Companion output
and reversible RAM collection commits,
guarded captured-channel reassignment with source-bound offline output and RAM collection commits,
protected speaker-volume RAM preferences and explicit opt-in app radio profiles,
an initial explicit official stable-release catalog and opaque artifact review,
a separately pinned Pocket firmware-member review/offline binary download,
bounded plain-text notes editing, reviewed native model
and model/notes bundle export, bounded existing Companion `.etx` inspection
and reviewed native archive export qualified with matching Companion,
a reversible Pocket 60-slot lifecycle qualified with matching Companion,
a separately tested, unreleased file-operation/recovery engine,
read-only models-only restore/apply review with synthetic-only execution tests,
separate protected radio-settings review with synthetic-only recovery checks,
a verification-only native YAML codec, unchanged-file downloads,
unit/component tests, browser smoke tests, code-style checks, and CI. The
[setup checklist](SETUP_TASKS.md) records the implementation scope and decisions.

The [implementation backlog index](IMPLEMENTATION_TASKS.md) links to smaller
[milestone documents](IMPLEMENTATION_TASKS/) covering planned backup/restore,
model editing, and broader Companion/Buddy replacement work, starting with
RadioMaster Pocket ELRS / EdgeTX v2.12.4.

The [R04 hardware qualification kit](R04_HARDWARE_QUALIFICATION.md) defines a
candidate OS/browser matrix, supervised bench protocol and private evidence
template. It is preparation only: no physical writes or environments are
qualified, and public model/settings apply remains disabled.

The [curated compatibility fixtures](tests/fixtures/pocket-2.12.4/README.md)
contain minimized, de-identified radio and Companion captures. Verify their
digests and settings checksums with `npm test -- tests/unit/PocketFixtures.test.ts`.
The original `tests/data/pocket-fixtures/` input is private, ignored by Git and
Prettier, and can be moved outside the repository or removed after retaining a
private backup. Curated settings contain synthetic calibration and must never
be restored onto a radio.

## Development

The skeleton uses Vue 3 Composition API, strict TypeScript, Vite 8, Nuxt UI 4,
and Tailwind CSS 4. It is a client-side Vite app, not a Nuxt application.
Direct dependencies are pinned in `package.json`; `package-lock.json` locks the
complete dependency tree.

The baseline follows the setup investigation, with these adjustments:

- Node **26.12.0** and npm **11.20.0** use the existing, compatible local toolchain
  rather than requiring another runtime installation.
- Vue's Vite plugin is **6.0.11** rather than the reference's `6.0.1`, because the
  newer plugin declares Vite 8 support.
- Nuxt UI uses explicit imports and `router: false`; Vue Router and Pinia are
  deferred until the app needs them. PWA/offline support, native wrappers,
  localization, and radio features are outside this skeleton.
- ESLint **10.15.0** and typescript-eslint **8.73.0** include compatible advisory
  fixes beyond the reference versions.

### Prerequisites and installation

Select Node **26.12.0** from `.nvmrc` and npm **11.20.0** from `packageManager`.
The engines check rejects unsupported versions. With
[nvm](https://github.com/nvm-sh/nvm):

```sh
nvm install
nvm use
npm ci
npx playwright install chromium firefox webkit
```

Other Node managers work too: select the version in `.nvmrc` and ensure npm
matches `packageManager`. Browser installation is separate from `npm ci`.
On Linux CI, use `npx playwright install --with-deps chromium firefox webkit` to
include required system libraries. Chromium-only checks remain available with
`npm run test:smoke -- --project chromium`.

### Commands

| Purpose                                             | Command                                                                                                                  |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Start development server with HMR                   | `npm run dev`                                                                                                            |
| Build static output in `dist/`                      | `npm run build`                                                                                                          |
| Preview built output                                | `npm run preview`                                                                                                        |
| Check application, test, and configuration types    | `npm run typecheck`                                                                                                      |
| Lint / fix lint issues                              | `npm run lint` / `npm run lint:fix`                                                                                      |
| Check / apply formatting                            | `npm run format:check` / `npm run format`                                                                                |
| Run unit/component tests once / watch               | `npm test` / `npm run test:watch`                                                                                        |
| Run one unit-test file                              | `npm test -- tests/unit/AppShell.test.ts`                                                                                |
| Run one named unit test                             | `npm test -- tests/unit/AppShell.test.ts -t "updates the heading"`                                                       |
| Build and run Chromium/Firefox/WebKit smoke tests   | `npm run test:smoke`                                                                                                     |
| Run one smoke-test file                             | `npm run test:smoke -- tests/smoke/app.spec.ts`                                                                          |
| Run one browser project                             | `npm run test:smoke -- --project chromium`                                                                               |
| Generate test-only codec verification artifacts     | `npm run codec:fixtures`                                                                                                 |
| Compare matching-Companion model exports            | `npm run codec:compare -- "/path/to/private-exports"`                                                                    |
| Generate name-only export qualification files       | `npm run model:export:fixtures`                                                                                          |
| Compare matching-Companion name-only reexports      | `npm run model:export:compare -- "/path/to/private-exports"`                                                             |
| Generate native ETX qualification cases             | `npm run companion:fixtures`                                                                                             |
| Compare actual Companion ETX reexports              | `npm run companion:compare -- "/absolute/path/to/private-exports"`                                                       |
| Generate model lifecycle qualification cases        | `npm run lifecycle:fixtures`                                                                                             |
| Compare actual Companion lifecycle reexports        | `npm run lifecycle:compare -- "/absolute/path/to/private-exports"`                                                       |
| Reviewed file-operation and recovery unit tests     | `npm test -- tests/unit/Operations.test.ts`                                                                              |
| Synthetic native recovery browser checks            | `npm run test:smoke -- tests/smoke/operations.spec.ts --project chromium --workers=1`                                    |
| Models-only restore domain and UI tests             | `npm test -- tests/unit/ModelApply.test.ts tests/unit/ModelApplyUi.test.ts`                                              |
| Models-only restore browser checks                  | `npm run test:smoke -- tests/smoke/model-apply.spec.ts --workers=1`                                                      |
| Protected settings domain and UI tests              | `npm test -- tests/unit/RadioSettingsRestore.test.ts tests/unit/RadioSettingsRestoreUi.test.ts`                          |
| Protected settings browser checks                   | `npm run test:smoke -- tests/smoke/radio-settings.spec.ts --workers=1`                                                   |
| Typed reference options and picker tests            | `npm test -- tests/unit/NativeReferenceOptions.test.ts tests/unit/NativeReferenceSelect.test.ts`                         |
| Reference inspection and timer integration tests    | `npm test -- tests/unit/ModelBrowser.test.ts tests/unit/TimerNotesUi.test.ts`                                            |
| Read-only Inputs reference domain/UI tests          | `npm test -- tests/unit/ModelInputReferences.test.ts tests/unit/ModelInputReferencesUi.test.ts`                          |
| Single native Inputs reference identity test        | `npm test -- tests/unit/ModelInputReferences.test.ts -t "matches native index identity and inversion"`                   |
| Single two-source logical reference test            | `npm test -- tests/unit/ModelInputReferences.test.ts -t "keeps both source operands of FUNC_EQUAL"`                      |
| Single Diff source-parameter reference test         | `npm test -- tests/unit/ModelInputReferences.test.ts -t "recognizes only canonical expoData.*type 0"`                    |
| Single special-function source reference test       | `npm test -- tests/unit/ModelInputReferences.test.ts -t "recognizes only declared VOLUME special-function"`              |
| Inputs reference and model browser workflows        | `npm run test:smoke -- tests/smoke/models.spec.ts --workers=1`                                                           |
| Existing Mixes RAM domain/UI tests                  | `npm test -- tests/unit/ModelMixes.test.ts tests/unit/ModelMixesUi.test.ts`                                              |
| Single Mixes byte-preservation test                 | `npm test -- tests/unit/ModelMixes.test.ts -t "changes only six existing scalar spans"`                                  |
| Existing Mixes RAM browser workflow                 | `npm run test:smoke -- tests/smoke/mixes.spec.ts --workers=1`                                                            |
| Generate ten test-only Mixes cases                  | `npm run mixes:fixtures`                                                                                                 |
| Compare named Mixes reexports (strict data only)    | `npm run mixes:compare -- "/absolute/path/to/private-exports"`                                                           |
| Mixes verification tooling tests                    | `npm test -- tests/unit/ModelMixesVerificationCli.test.ts`                                                               |
| Single complete Mixes comparison test               | `npm test -- tests/unit/ModelMixesVerificationCli.test.ts -t "compares freshly reconstructed complete models"`           |
| Unqualified Mixes workbench domain/UI tests         | `npm test -- tests/unit/ModelMixWorkbench.test.ts tests/unit/ModelMixWorkbenchUi.test.ts`                                |
| Single lossless Mixes copy/order test               | `npm test -- tests/unit/ModelMixWorkbench.test.ts -t "preserves complete edited copies"`                                 |
| Single remaining Mixes source-plan test             | `npm test -- tests/unit/ModelMixWorkbench.test.ts -t "certifies every final line"`                                       |
| Generate 26 remaining test-only Mixes cases         | `npm run mixes:workbench:fixtures`                                                                                       |
| Compare remaining named Mixes reexports (data only) | `npm run mixes:workbench:compare -- "/absolute/path/to/private-exports"`                                                 |
| Remaining Mixes verification tooling tests          | `npm test -- tests/unit/ModelMixWorkbenchVerificationCli.test.ts`                                                        |
| Outputs RAM domain and UI tests                     | `npm test -- tests/unit/ModelOutputs.test.ts tests/unit/ModelOutputsUi.test.ts`                                          |
| Single Outputs domain test file                     | `npm test -- tests/unit/ModelOutputs.test.ts`                                                                            |
| Outputs RAM browser workflow                        | `npm run test:smoke -- tests/smoke/outputs.spec.ts --workers=1`                                                          |
| Generate test-only Outputs qualification cases      | `npm run outputs:fixtures`                                                                                               |
| Compare named Outputs reexports (data only)         | `npm run outputs:compare -- "/absolute/path/to/private-exports"`                                                         |
| Outputs verification tooling tests                  | `npm test -- tests/unit/ModelOutputsVerificationCli.test.ts`                                                             |
| Source-bound Outputs domain and export UI tests     | `npm test -- tests/unit/ModelOutputsExport.test.ts tests/unit/OutputsExportUi.test.ts`                                   |
| Single complete Outputs source-plan export test     | `npm test -- tests/unit/ModelOutputsExport.test.ts -t "reconstructs every final materialized channel"`                   |
| Single complete Outputs comparison test             | `npm test -- tests/unit/ModelOutputsVerificationCli.test.ts -t "compares every complete model"`                          |
| Existing Inputs RAM domain and UI tests             | `npm test -- tests/unit/ModelInputs.test.ts tests/unit/ModelInputsUi.test.ts`                                            |
| Generate test-only Inputs qualification candidates  | `npm run inputs:fixtures`                                                                                                |
| Compare named private Inputs reexports (data only)  | `npm run inputs:compare -- "/absolute/path/to/private-exports"`                                                          |
| Same-channel Inputs line RAM domain/UI tests        | `npm test -- tests/unit/ModelInputLines.test.ts tests/unit/ModelInputLinesUi.test.ts`                                    |
| Generate test-only Inputs line qualification cases  | `npm run inputs:lines:fixtures`                                                                                          |
| Compare named private Inputs line reexports         | `npm run inputs:lines:compare -- "/absolute/path/to/private-exports"`                                                    |
| Generate test-only Inputs channel cases             | `npm run inputs:channels:fixtures`                                                                                       |
| Compare eight private Inputs channel reexports      | `npm run inputs:channels:compare -- "/absolute/path/to/private-exports"`                                                 |
| Inputs channel comparison CLI tests                 | `npm test -- tests/unit/ModelInputChannelsVerificationCli.test.ts`                                                       |
| Inputs curve RAM domain/UI tests                    | `npm test -- tests/unit/ModelInputCurves.test.ts tests/unit/ModelInputCurvesUi.test.ts`                                  |
| Source-bound curve native output/UI tests           | `npm test -- tests/unit/ModelInputCurveExport.test.ts tests/unit/InputCurveExportUi.test.ts`                             |
| Read-only curve preview math/UI tests               | `npm test -- tests/unit/ModelInputCurvePreview.test.ts tests/unit/InputCurvePreviewUi.test.ts`                           |
| Single pinned integer curve preview test            | `npm test -- tests/unit/ModelInputCurvePreview.test.ts -t "matches independent pinned Diff/Expo vectors"`                |
| Single exact-source curve plan test                 | `npm test -- tests/unit/ModelInputCurves.test.ts -t "reconstructs complete ordered final pair plans"`                    |
| Single curve byte-preservation test                 | `npm test -- tests/unit/ModelInputCurves.test.ts -t "patches only two captured scalar tokens"`                           |
| Inputs curve RAM browser workflow                   | `npm run test:smoke -- tests/smoke/input-curves.spec.ts --workers=1`                                                     |
| Generate test-only Inputs curve cases               | `npm run inputs:curves:fixtures`                                                                                         |
| Compare eight private Inputs curve reexports        | `npm run inputs:curves:compare -- "/absolute/path/to/private-exports"`                                                   |
| Inputs curve comparison CLI tests                   | `npm test -- tests/unit/ModelInputCurvesVerificationCli.test.ts`                                                         |
| Inputs insertion RAM domain/UI tests                | `npm test -- tests/unit/ModelInputInsertion.test.ts tests/unit/ModelInputInsertionUi.test.ts`                            |
| Source-bound insertion native output/UI tests       | `npm test -- tests/unit/ModelInputInsertionExport.test.ts tests/unit/InputInsertionExportUi.test.ts`                     |
| Single complete insertion output test               | `npm test -- tests/unit/ModelInputInsertionExport.test.ts -t "includes every final insertion"`                           |
| Single insertion byte-preservation test             | `npm test -- tests/unit/ModelInputInsertion.test.ts -t "inserts only a new explicit-source default fragment"`            |
| Single insertion source-plan test                   | `npm test -- tests/unit/ModelInputInsertion.test.ts -t "reconstructs complete canonical source-certified plans"`         |
| Inputs insertion RAM browser workflow               | `npm run test:smoke -- tests/smoke/input-insertion.spec.ts --workers=1`                                                  |
| Generate test-only Inputs insertion cases           | `npm run inputs:insertions:fixtures`                                                                                     |
| Compare eight private Inputs insertion reexports    | `npm run inputs:insertions:compare -- "/absolute/path/to/private-exports"`                                               |
| Inputs insertion comparison CLI tests               | `npm test -- tests/unit/ModelInputInsertionVerificationCli.test.ts`                                                      |
| Single strict insertion-comparison test             | `npm test -- tests/unit/ModelInputInsertionVerificationCli.test.ts -t "builds strict expectations"`                      |
| Single strict curve-comparison test                 | `npm test -- tests/unit/ModelInputCurvesVerificationCli.test.ts -t "builds strict expectations"`                         |
| Protected radio preferences and app profile tests   | `npm test -- tests/unit/RadioPreferences.test.ts tests/unit/AppRadioProfiles.test.ts tests/unit/RadioProfilesUi.test.ts` |
| Radio preferences / app profile browser checks      | `npm run test:smoke -- tests/smoke/radio-profiles.spec.ts --workers=1`                                                   |
| Official catalog / opaque artifact domain and UI    | `npm test -- tests/unit/DownloadCatalog.test.ts tests/unit/DownloadsUi.test.ts`                                          |
| Official download browser workflows                 | `npm run test:smoke -- tests/smoke/downloads.spec.ts --workers=1`                                                        |
| Pinned firmware domain / member UI tests            | `npm test -- tests/unit/FirmwareBundle.test.ts tests/unit/FirmwareMemberUi.test.ts`                                      |
| Pinned firmware browser workflows                   | `npm run test:smoke -- tests/smoke/firmware-member.spec.ts --workers=1`                                                  |
| Verify an explicitly supplied reference ZIP         | `npm run firmware:verify -- "/absolute/path/to/edgetx-firmware-v2.12.4.zip"`                                             |

Development serves `http://127.0.0.1:5173`; preview serves
`http://127.0.0.1:4173`. Ports are strict: stop the process occupying the port
or pass a different port to an interactive server, for example
`npm run dev -- --port 5174`. Smoke tests require port 4173 to be free and manage
their own preview server; do not start one manually.

The smoke tests check the production page and reload, stylesheet application,
uncaught errors, console errors/Vue warnings, failed same-origin requests,
unchanged-file downloads, and selection/permission/cancellation behavior.
Failures are configured to produce a report in `playwright-report/` and
screenshots/traces in `test-results/`. These are generated files, not source.

If Playwright reports a missing browser, run `npx playwright install chromium firefox webkit`
after installing/updating dependencies. If npm reports `EBADENGINE`, select the
pinned Node/npm versions before retrying. No sibling repositories, credentials,
native SDKs or radio are required. The optional official-download catalog makes
only explicit anonymous public GitHub requests; ordinary tests mock those
requests and do not depend on external services.

### Local workspaces (F02/F03)

Run `npm run dev` and open `http://127.0.0.1:5173`.

- **Select files or archives** accepts ordinary files, ZIPs and `.etx` archives.
  Successful captures detach their bytes into a RAM snapshot. Archives remain
  opaque files; no YAML/content validation or radio identification is attempted.
- **Select directory (read-only)** uses a supporting Chromium browser's native
  picker on HTTPS or localhost. The workspace records relative paths, nested and
  empty directories, file metadata, original bytes and diagnostics without
  writing to the source.
- **Inventory** paginates all recorded entries, including unknown, empty and
  malformed files. Unreadable/oversized files retain their metadata and diagnostic
  rows; the workspace is explicitly marked incomplete.
- **Download original** uses captured bytes even if the source changes afterward.
  The browser controls destination/completion; save outside the radio/SD card and
  verify the result. A file download or workspace snapshot is not a radio backup.
- **Backup** provides scope, inventory and source-profile review, followed by
  archive generation and a separate download action as described below.
  **Restore** links to the dedicated backup inspection/preview panel.
  Verified data can be reconstructed into a new offline child folder on supporting
  Chromium browsers, or prepared as a write-free manual-extraction ZIP.
- **Cancel capture** preserves the previous workspace. Byte reads are abortable;
  an uncancellable directory metadata operation may need to finish first.
- **Close workspace** releases the app's selection/snapshots without changing
  source files. Workspaces are not automatically persisted and disappear on reload.
- Browsers without the directory API retain file selection/download. Denied
  permissions and cancellation are shown explicitly.

The approved initial capture limits are **512 MiB total, 64 MiB per file,
20,000 recorded entries and 64 nested directory levels** (the source root is
level zero). Entry/depth limits stop further enumeration and identify unscanned
regions; an incomplete workspace never implies that all source files are known
or backed up. Files that fit the remaining byte budget can still be captured.
Capture is file-by-file, not an atomic filesystem transaction; keep the source
unchanged while opening it.
The byte limits apply to captured payload per workspace, not total browser heap:
the previous snapshot and temporary read buffers can coexist during replacement.
Opening another workspace replaces the previous snapshot only after capture
finishes; cancellation keeps the previous workspace.

Workspace-focused checks:

```sh
npm test -- tests/unit/Workspace.test.ts tests/unit/WorkspacePanel.test.ts
npm run test:smoke -- tests/smoke/workspace.spec.ts
```

Native OS picker selection/cancellation was manually confirmed for F02. Automated
Chromium coverage also reads nested origin-private filesystem handles and verifies
that a later source edit does not alter captured downloads; it does not automate
the OS picker itself. Firefox and WebKit cover file/download, workspace,
navigation, cancellation and diagnostic workflows.

### Backup scope and inventory review (B01)

Open the SD-card root with **Select directory (read-only)**, then choose **Backup**.
Review plans the backup without writing source files. Archive generation and
download are separate B02 actions below.

- **Full-SD** includes every recorded file and directory, including custom,
  unknown and malformed content. Coverage is only the selected directory tree,
  not proof that the whole physical SD card was selected.
- **Configuration only** includes all of `RADIO/` and `MODELS/`, including unknown
  files, notes and metadata, plus root files `edgetx.sdcard.version` and
  `edgetx.sdcard.target`. Sounds, scripts, images, logs, firmware files and other
  root content are excluded. This is not a full or self-contained SD backup.
- The inventory shows every inclusion/exclusion, source size, capture failure and
  empty directory. Use the filter and pages to review all entries. An incomplete
  capture blocks review readiness in either scope, even if an unreadable entry
  would be excluded. Directories in an incomplete capture are not assumed empty.
- **Optional source profile** defaults to unknown. Captured `RADIO/radio.yml`
  declarations are informational; selecting Pocket ELRS/v2.12.4 explicitly
  enables the F04 radio-file subset/checksum check. `format-match` does not
  validate models or identify a physical radio. Unknown, mismatched and
  unsupported content remains in the raw selection without conversion.
- The proposed `.zip` filename must not match any recorded source filename or
  directory name, including excluded entries. A separate acknowledgement requires
  retaining the eventual backup away from the radio/source tree. No output
  location has been selected. Browser downloads cannot confirm the final location;
  never save over the source or onto the radio/SD card.
- Installed MCU, bootloader and RF-module firmware is **not captured**, even
  when firmware files are present on the SD card. Individually selected files or
  opaque `.etx`/ZIP archives cannot qualify as these directory backup scopes.

Review choices survive Inventory/Backup/Restore navigation, but reset when the
workspace changes. Profile inspection uses captured bytes, not a fresh source
read. The raw workspace's content-validation state remains unchanged.
**Review ready is not a retained or verified backup.**

Focused checks:

```sh
npm test -- tests/unit/BackupInventory.test.ts tests/unit/BackupProfile.test.ts tests/unit/BackupPanel.test.ts
npm run test:smoke -- tests/smoke/backup-inventory.spec.ts
```

### Lossless backup archive export (B02)

After reviewing a complete directory selection, choose **Create backup archive**.
This generates a ZIP in RAM; it does not start a download or confirm a saved backup.
Then choose **Download backup archive**, save outside the source/radio tree, and
verify the file. The browser controls the actual destination and download
completion; the app reports only a download request, never confirmed retention.

- Container version **1** uses root `manifest.json` and a separate `payload/`
  namespace. Manifest entries record original paths, file sizes, SHA-256 digests
  and captured modification times where available. It also records scope,
  capture window, selected-directory coverage, generator version, every
  configuration exclusion and source-profile confidence. Physical identity,
  content compatibility and authenticity remain unverified.
- Every included file is stored **without compression or modification**. Unknown,
  malformed, empty and binary files survive; directory entries preserve empty
  folders. A source file named `manifest.json` is stored under `payload/`, not
  confused with container metadata. ZIP timestamps are generation metadata;
  original captured file times are in the manifest. Earlier B02 exports may
  have different local/central generation timestamps; inspection does not treat
  these unauthenticated timestamps as payload integrity. New output freezes each
  entry's generation time for consistent ZIP headers.
- Generation uses incremental ZIP output and hashes **one captured file at a
  time**. It inherits the 512 MiB payload, 64 MiB/file, 20,000-entry and 64-level
  capture bounds. Additional limits are **4096 UTF-8 bytes per relative path**
  and **16 MiB of manifest metadata**; output is bounded by payload, manifest and
  worst-case ZIP-header overhead. Exceeding a bound fails explicitly without
  dropping or rewriting entries.
- This is bounded **in-memory** generation, not streaming to disk. The raw
  workspace, generated archive, temporary file read and hash buffers can coexist.
  It does not assume every SD card fits in memory. SHA-256 needs a supporting
  browser on HTTPS or localhost.
- **Cancel archive generation** discards partial output. An active SHA-256
  operation may need to finish before cancellation completes. Source selection,
  closing and navigation are disabled during generation/download.
- Changing scope, profile, filename, retention acknowledgement or source releases
  the app's generated archive. **Discard generated archive** also releases it.
  A previously requested browser download remains controlled by the browser.
  Closing/reloading does not automatically persist workspaces or generated ZIPs.

SHA-256 detects changed payload bytes; it does **not** authenticate the source.
Unit tests and downloaded-archive browser tests independently reopen every
generated payload and compare its bytes/digest, including empty/binary files and
directories. **Read-only inspection is available below; offline restore is
B04.** The ordinary raw workspace selector still treats ZIP/.etx files as opaque
source files. This is not
a Companion document, installed-firmware backup or enabled radio restore.

Focused checks:

```sh
npm test -- tests/unit/BackupArchive.test.ts tests/unit/BackupPanel.test.ts tests/unit/LocalFilesPanel.test.ts
npm run test:smoke -- tests/smoke/backup-export.spec.ts
```

### Backup inspection and restore preview (B03)

Use **Select backup archive for inspection** in the standalone inspection panel,
then choose **Inspect backup archive**. It is available without opening a raw
workspace. The raw workspace's Restore view links to the same panel.
Selection alone does not validate an archive. Only complete verification produces
the **Verified restore inventory**; an invalid, cancelled or newly selected
archive never retains an old preview as if it were the new result.

- The supported container is Configurator version **1**, using **stored
  (uncompressed), unencrypted ZIP32** entries as produced by B02. Compression,
  ZIP64, multi-disk layouts, extra fields and ZIP comments are explicitly
  unsupported. No decompression is attempted, including for archive bombs.
  Ordinary ZIPs and Companion `.etx` documents are not interpreted as backups.
- ZIP local/central names, attributes, flags, offsets, sizes, CRC-32 values and
  streaming data descriptors must agree. Unexpected data, links/special entries,
  unlisted/missing members, traversal, absolute/drive/alternate-stream paths,
  file/directory conflicts and case/Unicode-normalized aliases are rejected.
  Paths are never normalized, repaired or silently rebased. Export also refuses
  colon-containing relative paths so newly generated backups meet this boundary.
- A bounded, strict UTF-8/JSON manifest parser rejects duplicate/escaped duplicate
  keys, nesting over **12 levels** and excessive nodes. The version-1 schema,
  scope membership, parent paths, sizes and exclusions must be consistent;
  unknown versions/schema fields report unsupported rather than being dropped.
- Inspection inherits B02's **512 MiB payload, 64 MiB/file, 20,000 recorded paths,
  64 directory levels, 4096 UTF-8 bytes/path and 16 MiB manifest** bounds, with
  finite archive/central-directory limits. It reads archive ranges rather than
  loading the whole ZIP into a raw workspace. Every file's ZIP CRC-32 and
  **SHA-256** must match before any verified preview is published.
- Original verified bytes are detached into RAM; empty files/directories and
  unknown content remain present. The preview paginates included paths/sizes and
  every exclusion. **Close backup inspection**, replacement or reload releases
  the app's inspection data. Other raw/generated workspace data may coexist.
- **Cancel backup inspection** discards partial results. The active
  checksum/hash operation may need to finish first. Source/export controls are
  gated while inspection runs; no directory or write permission is requested.

Archived source names, capture windows, generator versions and profile confidence
are **claims from the manifest**, not newly authenticated facts. The preview does
not requalify a profile, validate native YAML/models, identify the physical radio
or prove full physical SD-card coverage. Digests provide integrity, not
authenticity. Installed MCU/bootloader/RF firmware remains outside the backup.
**Inspection selects no target folder and writes no files.** Separate offline
restoration actions are described below; radio restore/apply stays disabled.

Focused checks:

```sh
npm test -- tests/unit/BackupInspection.test.ts tests/unit/RestorePreview.test.ts
npm run test:smoke -- tests/smoke/backup-export.spec.ts
```

### Native offline restoration (B04)

After inspection, **Offline restore: new local folder** offers destination-only
write access on supporting Chromium browsers over HTTPS/localhost. Source access
remains read-only. This reconstructs raw offline data, not qualified radio settings.

1. Acknowledge choosing an ordinary local parent **outside the source/radio/SD
   card** and keeping the destination unchanged during restoration. The app
   cannot determine its absolute path or whether it belongs to a physical radio.
2. Choose **Select offline parent (read/write)** and grant permission in the OS
   picker. Selection alone creates nothing. Review the generated
   `edgetx-offline-<UUID>` child name.
3. Choose **Create and verify new offline folder** separately. The app preflights
   genuine in-session verified payloads, portable paths and child-name conflicts,
   then creates a new child, parents and files. Existing children, files or
   case/Unicode name aliases are not deliberately reused or overwritten.
4. Review the **Offline restore report**. Success requires exact final path/kind
   inventory and size/SHA-256 readback of every file. Empty directories, unknown
   binary content and an original `manifest.json` survive; scope exclusions do
   not reappear. No container wrapper or metadata is added. Timestamps,
   permissions and filesystem attributes are not preserved.

The browser has **no atomic exclusive-create or whole-tree transaction**.
Repeated conflict/identity checks and final readback detect changes but cannot
guarantee protection against a simultaneous external editor/sync process. Keep the
destination unchanged and connected. The parent scan is bounded to 20,000
entries; use a smaller parent if it exceeds that limit.

Cancellation, permission loss, disconnection, conflicts and readback failures
produce a failed/cancelled report with folder-creation state, failure stage/path,
per-entry pending/touched/verified/failed states and any writer-abort failure.
Native operations/hashes may need to finish before cancellation takes effect.
Any partial child remains on disk: **no automatic rollback, cleanup, merge or
resume** occurs. Keep it separate for review; **Review another new folder**
uses a different name. Verification records the last readback, not a guarantee
against subsequent edits or a filesystem durability/power-loss guarantee.

The destination handle and report are RAM-only. **Download restore report**
requests a separate JSON download (saving remains unconfirmed). Closing inspection
or reloading releases app state but never removes disk output. The real OS
picker/permission/explicit-start flow passed its manual check using the synthetic
non-radio demo. Automated native tests use test-owned memory/Chromium OPFS only,
never a user folder; rerun the human picker check when changing this flow.
Radio restore/apply remains disabled.

Focused checks:

```sh
npm test -- tests/unit/NativeRestore.test.ts tests/unit/OfflineExtraction.test.ts tests/unit/RestorePreview.test.ts
npm run test:smoke -- tests/smoke/backup-export.spec.ts
```

### Manual-extraction fallback (B04)

After a successful inspection, **Offline restore: manual-extraction ZIP** can
prepare the verified tree for manual extraction, including on browsers without
native destination access.

1. Choose a distinct extraction `.zip` filename and acknowledge saving away from
   the source/radio, extracting into a **new empty local folder**, rejecting
   overwrite prompts, and checking the resulting tree.
2. Choose **Prepare extraction ZIP**. Only a genuine successful inspection from
   this app session can supply the payload; copied manifests or an asserted
   `verified` flag cannot bypass inspection.
3. Choose **Download extraction ZIP** separately. Extract it manually using a tool
   that preserves exact paths, binary content and empty directories. Compare
   file sizes and SHA-256 digests with the verified inventory. The app cannot
   confirm saving, extraction, destination conflicts or post-extraction readback.

The extraction ZIP contains **only original included paths at its root**: it has
no added `payload/` wrapper or container manifest. A genuine source file named
`manifest.json` remains an ordinary original file. Recorded exclusions are not
restored. Empty files/directories and unknown content are retained. The output
is a plain ZIP, **not** a versioned Configurator backup or Companion `.etx`;
keep the original backup.

Preparation reuses bounded, incremental stored ZIP output and reads one verified
file at a time. The raw workspace, inspected payload and output can coexist in
RAM. Cancellation discards partial generation; filename/acknowledgement/source
changes release generated output. Nonportable segments (reserved device names,
reserved characters, trailing dots/spaces or overlong UTF-8 names) fail explicitly,
without renaming or dropping entries. Manual extraction remains outside the app:
never extract onto a radio or accept overwrite prompts. No destination/write
permissions or folder writes are requested by this fallback. Neither restore
path performs automatic cleanup or radio apply.

Focused checks:

```sh
npm test -- tests/unit/OfflineExtraction.test.ts tests/unit/BackupArchive.test.ts
npm run test:smoke -- tests/smoke/backup-export.spec.ts
```

### Read-only model browser (E01)

Open a raw workspace and choose **Models**. Direct YAML children of `MODELS/`,
or individually selected YAML files, are candidates; ZIP/.etx files remain opaque.
The catalogue retains invalid, unsupported, oversized and metadata entries.
Captured originals are never edited, converted or written. Qualified models can
open a separate RAM-only name draft as described below.

- **Model format context** defaults to unknown. Explicit Pocket ELRS/v2.12.4
  selection checks only the existing pinned codec subset; it does not identify
  hardware, validate every model field or qualify export/radio writes.
- Filenames, numeric filename indices, saved names, labels and module/receiver
  IDs are separate declarations. Duplicate names/indices, filename gaps,
  incomplete capture and missing organization metadata are reported without
  renumbering models or treating gaps as proof of empty radio slots.
- A unique captured `RADIO/radio.yml` can supply saved active declarations.
  Only explicit matching Pocket context with qualified radio settings resolves
  its numbered `currModel` reference. `currModelFilename` stays a separate
  declaration; it does not override Pocket numbering. No connected-radio state
  is inferred.
- **Inspect** shows setup/header, timer, input, mix, output and RF collection
  counts plus original scalar paths/tokens, including unknown fields.
  Missing groups do not imply defaults or disabled channels. RF identifiers
  are not slot numbers. Labels/list files remain raw metadata; unsupported
  organization profiles cannot reorder or edit models.
- Reads use captured bytes, one file at a time, under the codec's 1 MiB,
  50,000-node and 64-container limits. The catalogue paginates 100 entries.
  Details display the first 500 scalars and explicitly mark text longer than
  256 characters as display-truncated; originals remain unchanged. Structural
  ambiguity, aliases or invalid YAML cannot produce a trusted scalar view.

The pinned [storage implementation](https://github.com/EdgeTX/edgetx/blob/def35ad324896b45d6607d4778536b1bc5360d20/companion/src/storage/labeled.cpp)
distinguishes numbered models from label-capable organization; the
[model serializer](https://github.com/EdgeTX/edgetx/blob/def35ad324896b45d6607d4778536b1bc5360d20/companion/src/firmwares/edgetx/yaml_modeldata.cpp)
places module/receiver IDs in `header.modelId`, separately from storage indices.

```sh
npm test -- tests/unit/ModelBrowser.test.ts tests/unit/NativeYaml.test.ts
npm run test:smoke -- tests/smoke/models.spec.ts
```

### Reversible RAM-only model drafts (E02)

In **Models**, explicitly select **Pocket ELRS / v2.12.4**, inspect a qualified
model and choose **Start RAM-only model draft**. Unknown profiles, unsupported/
invalid models, ambiguous captures and organization metadata cannot start drafts.
This is verification-only experimentation, not a native-file export or a radio write.

1. Type a **Draft model name** and choose **Apply name to RAM draft**. The pinned
   codec validates the existing name scalar's supported characters and ten-character
   limit. Invalid/over-limit input remains visible and is rejected without
   truncation, modifying the valid draft or consuming an undo step.
2. Review typed original/draft values in **Draft semantic changes** and the
   filename, byte sizes, enclosing changed byte offsets and original/draft scalar
   tokens in **Draft file review**. Offsets are zero-based and end-exclusive.
   A general enclosing span can contain unchanged bytes between separate edits;
   E04 adds existing timers/notes; C02 adds supported existing Inputs scalars to the RAM draft.
3. Use **Undo draft command** / **Redo draft command**. One applied name/timer/Inputs batch is one
   command. At most **100 undo steps** are retained, with a visible discarded-step
   count when full; the immutable original is never dropped. A valid new command
   after undo discards the redo branch; rejected and semantic no-op commands do not.
4. **Discard unapplied text** restores the last valid draft input. Unapplied
   text, including invalid input, counts as unsaved and disables undo/redo until
   applied or discarded. **Reset draft to original** restores exact captured
   bytes, clears unapplied text and clears undo/redo history.

Candidates are rebuilt from immutable original bytes using existing scalar
ranges, not serialized whole-document YAML or repeatedly rewritten drafts.
Reverting a value restores its original byte spelling. Comments, unknown fields,
line endings, filenames/slots and RF declarations remain unchanged. The
catalogue and raw scalar inventory continue to show captured originals.
Backups and **Download original** also use original snapshots, never draft data.

Switching model/profile, leaving Models, closing the draft/workspace or replacing
the source presents a focused **Discard unsaved model draft?** review when a
draft or unapplied text would be lost. **Keep model draft** cancels the action.
**Discard draft and continue** explicitly releases the draft before continuing;
it remains discarded even if a subsequent picker is cancelled or capture fails.
Directory selection starts from that confirmation click, retaining fresh browser
user activation rather than opening a picker behind the review.

Only one draft is held, in RAM. A `beforeunload` handler requests a browser
close/reload warning while dirty, but browser/platform restrictions can suppress
it; it is not persistence or recovery. Confirmed reload/close drops drafts.
Undo/reset do not undo downloads, offline folder writes or hardware operations.
The separate E03/E04 path below prepares reviewed native downloads; requesting a
download never marks the draft saved or clears dirty state. Source writes,
backup replacement and radio apply remain disabled.

Focused checks:

```sh
npm test -- tests/unit/ModelDraft.test.ts tests/unit/ModelDraftUi.test.ts tests/unit/ModelBrowser.test.ts
npm run test:smoke -- tests/smoke/models.spec.ts
```

### Native model export (E03/E04)

In a qualified Pocket ELRS/v2.12.4 draft, **Native model and notes export** prepares a
single native YAML file. This is not a Configurator backup or Companion `.etx`
document. The narrow export boundary reconstructs only `header.name` and supported
existing timer scalars from the captured original; it never trusts arbitrary draft
bytes or exports saved timer runtime, mixes or radio settings.

- The existing filename must be `model00.yml` through `model99.yml` (case is
  retained). No filename, numeric index or slot is invented or renumbered;
  that format is not proof of radio slot capacity, identity or compatibility.
  Other filenames remain available as captured originals, not renamed exports.
- The pinned name rule allows at most ten supported ASCII monochrome characters
  (therefore at most ten UTF-8 bytes). Invalid/unapplied text blocks preparation
  and download. No-op exports retain exact original bytes; changed exports retain
  RF declarations, unknown fields, comments and line endings outside the existing
  name/timer/qualified Inputs scalar tokens. The source remains unchanged.
- Review **Model notes association review**, including old/new-name matches,
  empty versus uncaptured files, directories and possible new-name ownership
  conflicts. Only captured paths are checked. Individually selected files provide
  basename hints, not proof of their folder or other notes being absent.
- Acknowledge the notes review and saving to a **new empty offline folder** away
  from source/radio/SD card, retaining the original filename and rejecting
  overwrite prompts. Neither acknowledgement proves the browser's final location.
- Choose **Prepare native model file**. The app rechecks captured-byte completeness,
  filename, explicit profile, native qualification and name/timer/Inputs limits, then hashes
  original/output bytes. Prepared bytes and SHA-256 values are RAM-only; digests
  provide integrity, not authenticity or safe radio deployment.
- Choose **Download native model file** separately. Saving, destination and final
  filename remain unconfirmed. Verify the saved file and reject any browser
  filename suffix/overwrite decision that changes the intended identity.
  Dirty warnings remain active for edited drafts after a download request.

Edits, undo/redo/reset, source/profile/revision changes or changed acknowledgements
release prepared output and require fresh review. **Cancel native preparation**
waits for the current parse/hash if necessary and publishes no partial result.
Errors are explicit; source/navigation/other operation controls stay busy until
preparation settles. A previously requested browser download cannot be revoked
by releasing app state.

The [pinned manual monochrome notes reader](https://github.com/EdgeTX/edgetx/blob/def35ad324896b45d6607d4778536b1bc5360d20/radio/src/gui/common/stdlcd/model_notes.cpp)
tries `MODELS/<name-with-underscores>.txt`, then literal spaces.
Startup notes lookup reverses this priority; E04 requires an explicit source
choice rather than silently resolving two candidates.
[Companion](https://github.com/EdgeTX/edgetx/blob/def35ad324896b45d6607d4778536b1bc5360d20/companion/src/firmwares/modeldata.cpp)
lowercases the underscore form. Empty numbered names can use localized default/
slot-based paths that this review does not guess. No notes contents are read or
executed by the review, and no note is copied, renamed, merged, deleted or
overwritten by model-only export. E04 adds the separate notes workflow below.

Focused checks, including a single named test:

```sh
npm test -- tests/unit/ModelNameExport.test.ts tests/unit/ModelNameExportUi.test.ts tests/unit/ModelNotes.test.ts
npm test -- tests/unit/ModelNameExport.test.ts -t "retains no-op bytes exactly"
npm run test:smoke -- tests/smoke/models.spec.ts
```

Both native- and Companion-origin name-only exports passed the matching
**Companion 2.12.4** open/reexport check without warnings. The name was exactly
**TenChars10**, and the reexport comparison retained the existing qualified
typed fields. This qualifies the restricted name-only workflow, not whole-model
equivalence or radio writes.

To reproduce qualification when changing the export boundary:

1. Run `npm run model:export:fixtures` **after browser tests**, which clear
   `test-results/`. The helper exercises the same restricted export core as the
   UI. Its ignored `test-results/e03-model-name/` output includes native and
   Companion-origin `MODELS/model07.yml`, two `*.TEST-ONLY.etx` verification
   wrappers and `expected.json`. These are **synthetic test data; never copy them
   onto a radio**. The wrappers are not a production `.etx` export feature.
2. Open both test wrappers in matching **Companion 2.12.4** without warnings.
   The model name must be exactly **TenChars10**, including its final zero.
   Reexport each model outside this repository as
   `e03-native-companion-export.yml` and `e03-companion-companion-export.yml`.
3. Run `npm run model:export:compare -- "/path/to/private-exports"`.
   It reads only those named reexports, bounded to 1 MiB each, and compares the
   name and existing qualified typed fields against each baseline. This checks a subset, not
   whole-model equivalence, note ownership or hardware compatibility.

No automatic folder write, note mutation or radio apply is enabled by this path.

### Existing timers and reviewed notes bundles (E04)

The existing-only timer/notes implementation passed **Companion 2.12.4**
qualification for all four native/Companion-origin baseline/edited cases:
opening without warnings, timer/notes display, and actual model reexport
comparison including saved timer runtime. This qualifies the tested subset,
not whole-model or hardware equivalence. No production Companion document
export or radio write is enabled by this loose-file E04 workflow; existing
Companion documents use the separate E05 path below.

**Timers:** Only existing scalars in the three native timer slots are editable.
Absent records/fields stay explicit and read-only; no defaults are inserted.
Names allow three supported monochrome characters. Modes are `OFF`, `ON`,
`START`, `THR`, `THR_REL` and `THR_START`; triggers use validated native switch
tokens, never a fallback to `NONE`. `START` latches on its switch; the other
running modes remain switch-gated. Persistence codes `0/1/2` mean off/flight/
manual reset. Countdown base codes `0/1/2/3` mean silent/beeps/voice/haptic;
extra haptic `1` is supported only with explicit beeps or voice. Countdown start
codes `-2/-1/0/1` mean 5/10/20/30 seconds. Minute announcement and elapsed
announcement flags are `0/1`.

New start edits use the pinned Pocket on-radio editor's **0..32399 seconds**
range. The existing codec's 0..86399 range is unchanged, so previously supported
larger values survive unchanged. Blank numeric input is not zero. Either model
Apply button validates **all pending name/timer/Inputs fields atomically**. It does not
discard pending notes text. Changing a mode or announcement never resets a
trigger, countdown start or saved runtime `value`; runtime is always read-only.
These mappings follow the pinned [timer serializer](https://github.com/EdgeTX/edgetx/blob/def35ad324896b45d6607d4778536b1bc5360d20/companion/src/firmwares/edgetx/yaml_modeldata.cpp)
and [native timer logic](https://github.com/EdgeTX/edgetx/blob/def35ad324896b45d6607d4778536b1bc5360d20/radio/src/timers.cpp).

**Notes:** Choose an original-name captured source explicitly, or **Create new
notes**. Missing notes and an existing empty file are distinct; even a new empty
file requires **Apply notes to RAM draft**. The pinned Pocket reader consumes
at most **2048 bytes**. Editing requires strict UTF-8 within that byte limit,
without BOM, unsupported control characters or mixed/lone-CR line endings.
Unsupported sources remain read-only with **Download original notes bytes**;
nothing is truncated or silently converted. Uniform LF/CRLF and exact no-op
bytes are preserved; new notes use LF. Textarea newline normalization alone
does not make unchanged CRLF notes dirty. Notes have separate 100-step
undo/redo/reset. **Reset draft to original** also clears notes selection/drafts.
Unapplied/invalid notes, applied notes and association changes participate in
the same dirty/navigation/reload protection as model edits.

Notes/HTML/legacy escapes are never executed. Native fonts, escapes, tabs and
line clipping can display differently; UTF-8 acceptance is not a glyph promise.
Empty localized/slot-based filenames are not guessed.

**Bundle:** Select **Reviewed model + notes ZIP** under **Native output**,
review the exact two paths, notes association and uncertain capture coverage,
and acknowledge saving/extracting into a **new empty offline folder** away from
source/radio/SD card, without overwrites. **Prepare model and notes bundle** and
**Download model and notes bundle** are separate. The bounded ZIP contains only
`MODELS/modelNN.yml` and the explicitly selected/applied notes file, with
model/notes/bundle SHA-256 values. It is not a full SD backup, Configurator
backup or Companion `.etx` document. Browser saving/extraction is unconfirmed;
downloads never clear dirty state.

Renaming creates a reviewed **copy-out association**, retaining source originals.
Known captured target filenames, case/NFC aliases or another candidate block a
new association; no overwrite, merge, move, deletion or ownership inference.
When the name is unchanged, an explicitly chosen original retains its exact
filename. Selected-file/incomplete captures cannot rule out uncaptured notes
or prove physical ownership. Pending input, edits/undo/reset, notes choices,
profile/source changes and changed acknowledgements invalidate prepared output.

Focused checks and qualification commands:

```sh
npm test -- tests/unit/ModelTimers.test.ts tests/unit/NotesDraft.test.ts tests/unit/ModelBundle.test.ts tests/unit/TimerNotesUi.test.ts
npm test -- tests/unit/NotesDraft.test.ts -t "distinguishes missing from existing empty files"
npm run test:smoke -- tests/smoke/models.spec.ts
npm run timers:notes:fixtures
npm run timers:notes:compare -- "/path/to/private-exports"
```

Generate fixtures **after browser tests**, which clear `test-results/`.
The helper exercises the actual captured-source bundle/export core on reviewed
native/Companion fixtures with three explicitly **synthetic existing timers**.
Ignored `test-results/e04-timers-notes/` contains baseline/edited native models,
actual two-file bundles, four test-only Companion wrappers and `expected.json`.
Wrappers use Companion's lowercase checklist names; native bundles retain
their reviewed native paths. Calibration and timer seeds are **test-only:
never deploy these files to a radio**.

Open all four `*.TEST-ONLY.etx` files in **Companion 2.12.4** without warnings.
Check baseline/edited timer rows and notes against `expected.json` (baseline:
`Trainer` / `Before flight`; edited: `TimerNotes` / `After flight`).
Reexport models outside the repository as
`e04-native-baseline-companion-export.yml`,
`e04-native-edited-companion-export.yml`,
`e04-companion-baseline-companion-export.yml` and
`e04-companion-edited-companion-export.yml`. The comparator reads only those
four bounded named reexports and checks all existing qualified fields and saved
timer runtime. Actual Companion opening/notes display remains a human gate;
automated equality is not whole-model or hardware qualification.

### Existing Companion documents (E05)

The native existing-document implementation passed **Companion 2.12.4**
qualification for all four stored/deflated no-op/edited cases: opening without
warnings, name/timer/notes display, and actual full-document reexport comparison.
This qualifies the tested subset, not whole-model or hardware equivalence.
It is separate from raw file selection, Configurator backups and loose-file
model/notes bundles.

1. Use **Open Companion .etx document**, not **Select files or archives**.
   The dedicated path snapshots the original and validates native ZIP32
   structure, paths and every member CRC before opening its actual inventory.
   Ordinary file selection still leaves archives opaque. Inspection failure
   does not replace the workspace; successfully captured originals remain
   available through **Download original Companion archive**, with the
   captured filename shown. Cancellation keeps the previous workspace/original.
2. Open **Models**, explicitly select **Pocket ELRS / v2.12.4**, and inspect
   an existing numbered model. The entire document needs one qualified
   `RADIO/radio.yml` and at least one `MODELS/modelNN.yml`. All recognized native
   YAML must qualify; malformed, mixed-version, oversized, ambiguous or unsupported
   organization blocks editing/export, not access to captured original bytes.
   Radio checksum/profile declarations are checked, not physical identity.
3. **Start RAM-only model draft** reuses the existing name/timer/Inputs/notes editors.
   Only supported existing name/timer/Inputs scalars and explicitly reviewed notes
   can change. This single-model view does not create/delete/reorder models or change
   active slots; use the separate **Model lifecycle** view below. No label,
   color/legacy conversion, general radio-settings edit or source/radio write.
4. Under **Native Companion archive export**, choose either retaining existing
   notes unchanged or including reviewed notes. A rename never silently makes
   old notes follow the new model name. Notes copies use Companion's lowercase
   underscore filename, retaining old-name originals and blocking captured
   aliases/collisions. Missing versus existing empty notes stays explicit.
   Review notes and saving to a **new empty offline folder**, without overwrites.
5. **Prepare native Companion archive**, then **Download native Companion
   archive**, are separate actions. A no-op retains the **whole original archive
   exactly**. Edited output retains every unedited member's bytes, including radio
   settings, unknown compatible assets, old notes and empty directories. ZIP
   compression, timestamps and other container metadata may change: edited output
   uses stored ZIP32. No Configurator manifest/payload namespace is added.
   Preparation/download never confirms saving or clears dirty state.

Native limits are **64 MiB input/output, 128 MiB expanded total, 64 MiB/member,
20,000 members**, an **8 MiB central directory**, **4096 UTF-8 bytes/path**,
**255 bytes/segment** and **64 path levels**. Known YAML keeps the **1 MiB**
codec cap; notes keep **2048 bytes**. Only stored/raw-deflate, unencrypted
ZIP32 without extra fields is supported. ZIP64, multi-disk, unsafe/nonportable
paths, case/Unicode/type aliases, links/special files, overlapping/hidden data,
conflicting headers/descriptors and failed CRCs are rejected without repair.
Raw DEFLATE uses bounded native `DecompressionStream`; actual expansion cannot
exceed the declared/preflighted size. A browser without raw-deflate streaming
reports an explicit unsupported error, never an unbounded extraction fallback.

Expanded data and temporary buffers coexist in RAM; these are payload limits,
not a heap guarantee. Highly compressed documents may inspect successfully but
exceed the 64 MiB **stored output** cap when edited; export then fails explicitly,
while no-op/original downloads remain available. Archive membership is not
physical SD coverage, a backup, authenticity or whole-model/hardware equivalence.
Imported notes, scripts and assets are never executed.

Focused checks and qualification:

```sh
npm test -- tests/unit/CompanionEtx.test.ts tests/unit/CompanionEtxUi.test.ts
npm test -- tests/unit/CompanionEtx.test.ts -t "retains the entire original archive exactly"
npm run test:smoke -- tests/smoke/companion-etx.spec.ts --workers=1
npm run companion:fixtures
npm run companion:compare -- "/absolute/path/to/private-exports"
```

Generate qualification artifacts **after browser tests**, which clear
`test-results/`. The helper exercises the actual E05 import/export core using
the fingerprinted Companion fixture and explicitly test-only deflated/edited
derivatives. Ignored `test-results/e05-companion-etx/` contains four
`e05-{stored,deflated}-{noop,edited}.TEST-ONLY.etx` documents and `expected.json`.
All have synthetic calibration; edited cases add synthetic timers and notes.
**Never deploy these files to a radio.**

In **Companion 2.12.4** with Pocket ELRS context, open all four without warnings.
No-op cases show `Trainer`; edited cases show `ETX Edit`, timer 1
`A01 / START / 240 seconds` and `After flight` / `Check controls` notes.
Use **Save As** on each full document into an outside-repository directory as
`e05-{stored,deflated}-{noop,edited}-companion-export.etx`, then run
`companion:compare` with its absolute path. It reads only those named regular
files, bounded to 64 MiB each with changed-file detection, validates actual
native archives and compares existing qualified model fields, edited timer
runtime and notes text. Actual opening/display confirmation is still a human
gate. Companion may drop unknown assets in its own reexport; this is distinct
from the app's verified unedited-member byte-preservation contract.

### Pocket model lifecycle (E06)

All five lifecycle cases passed **Companion 2.12.4 / Pocket ELRS** opening
without warnings, matching slot/active/name/default/timer/notes display and
actual full-document reexport comparison. This qualifies the tested offline
subset, not a radio or general model/hardware compatibility.

Open an existing native ETX through **Open Companion .etx document**, choose
**Model lifecycle**, and explicitly select **Pocket ELRS / EdgeTX v2.12.4**.
The entire captured archive must qualify and numeric `currModel` must reference
an existing slot. Loose files/directories, labels/color organization and
malformed/mixed-version archives cannot start this collection.

- Pocket has **60 native slots, 0..59**, written as `MODELS/model00.yml`
  through `model59.yml`. Create a verified default, duplicate the selected
  model, copy/import one explicitly reviewed native model, move to an
  **empty explicit slot**, delete model membership, or set a selected model
  active. No swaps, overwrites, bulk renumbering or filename-based RF identity.
- New models use the exact de-identified **Companion 2.12.4 Add model /
  cancelled-wizard** capture in `src/domain/edgetx/pocketDefault.ts`, not the
  Trainer fixture. It has four **AETR inputs/mixes** and **omits serialized
  RF/module and receiver-ID fields**. Creation requires the captured default
  channel-order context (`templateSetup: 21`). No RF settings, IDs or alternate
  channel-order defaults are invented.
- Native imports are bounded to **1 MiB**, captured and qualified before their
  incoming name, digest and RF declarations are reviewed. Copied/imported/moved
  module and receiver IDs stay unchanged. Potential equal identities and
  missing/unknown protocols remain warnings, never proof of no conflict,
  hardware equivalence or automatic binding.
- Moving the active model follows its stable model identity. Deleting it needs
  an explicit different existing replacement; deleting the last model is blocked.
  Only the existing numeric `RADIO/radio.yml` **`currModel` scalar and CRC**
  may change. Calibration, registration, `currModelFilename` and all other
  radio bytes stay untouched; no general radio editor is enabled.
- Select a model and use **Edit selected collection model** to reuse the
  existing name/timer/Inputs/notes editor. Apply pending model/notes inputs, review,
  then **Apply reviewed model edits to collection** for one collection command.
  This editor exports nothing independently. Original notes/assets stay;
  optional notes association copies are explicit and collision-safe.
  Deleting/moving a model never guesses notes ownership or removes notes.
  Duplicate/import commands can optionally include a selected/applied notes
  association copy, with the lowercase native target reviewed before commit;
  an occupied target is blocked and its original is retained.
- Collection commands retain **100 undo steps** with visible discarded counts;
  rejected/no-op commands preserve history and redo branches. Reset returns
  to the captured baseline. Pending operations and unapplied model/notes text
  participate in root keep/discard and best-effort reload/close warnings.
  Discarding a leaf editor does not discard previously applied collection
  commands. Shared busy/cancellation/stale/unmount guards cover capture,
  commands, export and download; nothing is persisted automatically.

Review final slots, active-slot/CRC changes, operations, RF/notes warnings and a
**new empty offline folder**. **Prepare native collection archive** and
**Download native collection archive** are separate. Export reconstructs only
allowed commands from immutable captured members, retains unknown bytes and
empty directories, and adds no Configurator namespace. A final byte/path
inventory no-op returns the **whole original archive exactly**, including a
move round trip. Changed output uses bounded stored ZIP32; compression,
timestamps/container metadata may change. E05's archive/YAML/notes bounds above
still apply. Generation/download never confirms saving or clears dirty state;
no source/SD/radio writes, rebinding or hardware qualification.

```sh
npm test -- tests/unit/ModelLifecycle.test.ts tests/unit/ModelLifecycleUi.test.ts
npm test -- tests/unit/ModelLifecycle.test.ts -t "moves active identity"
npm run test:smoke -- tests/smoke/model-lifecycle.spec.ts --workers=1
npm run lifecycle:fixtures
npm run lifecycle:compare -- "/absolute/path/to/private-exports"
```

Generate qualification cases **after browser tests** (which clear
`test-results/`). `scripts/model-lifecycle-verification.mjs` exercises the
actual engine with the fingerprinted native Companion fixture and exact
verified default. Ignored `test-results/e06-model-lifecycle/` contains five
`e06-{noop,defaults,copy-move,delete-active,import-edit-notes}.TEST-ONLY.etx`
documents and `expected.json`. **Synthetic calibration/timers/assets: never
deploy these files to a radio.**

In Companion **2.12.4 / Pocket ELRS**, open all five without warnings and check
slots, active model, names, default AETR inputs/mixes and edited timer/notes
against `expected.json`. Save each **full document** outside the repository
as its listed `e06-…-companion-export.etx`, then run `lifecycle:compare`.
Only those named regular files are read, bounded to 64 MiB with changed-file
detection. Comparison verifies native membership, active slot, existing typed
model/RF fields, edited runtime and notes. Human opening/display is still
required; generated expectations cannot substitute for actual reexports.
All five passed those human opening/display and actual reexport checks;
repeat them when changing this boundary. Companion's own asset
removal/normalization is separate from the engine's raw-byte preservation proof.

### Unreleased file-operation and recovery engine (R01)

R01 supplies an **internal engine and native adapters, not public apply
controls**. Source access remains read-only. Actual radio/SD writes, model
compatibility/same-unit checks, protected radio settings and hardware release
require separate caller qualification; R02 adds models-only review below,
while actual writes remain gated by **R04**. Only synthetic memory and isolated Chromium OPFS
targets are exercised here; this is not an OS-picker or radio-write qualification.

`src/features/operations/operations.ts` builds an immutable, in-session
`planFileOperations` result from a genuine B03-inspected backup, explicit
selected source files/deletions and a fresh complete target snapshot. Copied
verified flags and arbitrary replacement bytes cannot execute a plan.
The generic engine operates on **files with existing parent directories**:
no directory creation/deletion, inferred deletions, path normalization,
case/Unicode/type aliases or `RADIO/` mutations. Unselected content and
empty directories remain in the exact expected inventory. This is a file-I/O
boundary, not general model/hardware validation; future callers must supply
the additional model/active/RF safeguards before any release.

After explicit review, `executeFilePlan` rechecks the complete baseline,
then retains recovery material in a **separately selected ordinary offline
parent**, not equal to, inside, or an ancestor of the target. A fresh
`edgetx-recovery-{UUID}` child must be new and empty. It contains:

- `original.zip`: full captured original target, reopened through B03;
  `plan.json`: versioned operation paths, pre/post size/SHA-256 and expected
  inventories.
- `payload-NNNNN.bin`: immutable verified replacement bytes.
- `journal-NNNNNN.json`: append-only prepared/intent/verified/failure/
  cancellation/resumption/completion events, with sequence and previous hash.

Backup, payloads and plan are written, closed and read back before the
prepared event is committed. Each target mutation needs a retained intent
first; fresh file pre-images and retained backup/plan/payload hashes are
rechecked. File write/close or explicit nonrecursive file deletion is followed
by fresh post-image verification and a retained completion event. Final
target inventory and all recovery materials are verified before overall
completion. No-op plans create no recovery folder and call no target writer.
There is no automatic rollback, cleanup, overwrite of recovery artifacts or
promise that every interruption can be resumed.

`src/services/storage/nativeRecovery.ts` keeps native target/recovery handle
bindings plus plan and journal-tail hashes in origin-local IndexedDB
`edgetx-r01-recovery`. Transactions and readback precede acknowledgement.
Web Locks and in-process admission exclude overlapping operations/captures
within this browser origin, **not other apps, origins or browser profiles**.
Cached completion flags alone cannot authorize a new mutation; the retained
completion event is checked. File/directory identities and parent containment
use native APIs, not names or hashes as physical-radio identity.

After reload, recovery requires **explicit reselection of the same target
and recovery parent**, intact handle bindings and `inspectFileRecovery`.
It verifies schema/version/duplicate keys, original backup, replacement
hashes, journal chain/grammar, exact artifact membership and current target
images. Earlier verified files must match post-images, untouched files must
match original bytes, and an interrupted intent must match its known pre-
or post-image. Only a fresh private inspection plus explicit review can call
`resumeFileRecovery`; known post-images are acknowledged without repeating
their writes. Unknown partial bytes, changed/unselected content, missing
bindings and unanchored/truncated records block automatic resumption.
Clearing browser storage can remove bindings: the ordinary offline backup
remains outside the browser, but the engine will not guess the target or resume.

Reports retain per-file pending/intent/attempted/verified state, last confirmed
journal sequence, original-backup verification, stage/path, unexpected changes
and independent journal/abort errors. Failure/cancellation may leave partially
changed targets and partially created recovery material; retain both for
inspection. A readback alone is not a durably recorded completion. Browser
file creation/write/close/deletion and cross-store updates are **not an
all-files transaction** or a guarantee against external concurrent changes.
The target and recovery parent must remain unchanged; native APIs do not
provide conditional create/delete/compare-and-swap across those steps.

B02 limits still apply: **512 MiB captured payload, 64 MiB/file, 20,000
entries**, portable paths/segments and finite backup output. R01 permits at
most **40,000 file operations**, **16 MiB plan metadata**, **16 KiB/event**,
**16 MiB journal** and **160,008 events**. Known journal requirements are
preflighted, but storage quota/permission/write/readback can still fail.
Captured bytes, backups and temporary buffers coexist in RAM; these are
payload bounds, not heap or free-space guarantees.

```sh
npm test -- tests/unit/Operations.test.ts
npm test -- tests/unit/Operations.test.ts -t "retains backup/intents"
npm run test:smoke -- tests/smoke/operations.spec.ts --project chromium --workers=1
```

Memory tests exercise fresh/changed baselines, retention and journal failures,
permission/quota/close/readback errors, cancellation, known/unknown images,
forged/stale flags and recovery. Native checks use real Chromium OPFS,
IndexedDB handle cloning, genuine page reloads and cross-page Web Locks.
The test harness is built **in memory** with Vite and injected only into
isolated Playwright pages; it is not shipped as an app/debug write surface.
Its data is synthetic and must never be deployed to a radio.

### Models-only restore/apply review (R02)

R02 adds **read-only source/target qualification and explicit model review** to
the B03 Restore panel. Its execution path is tested only against synthetic
memory and isolated Chromium OPFS targets. **Public apply is hard-blocked
until R04 hardware qualification**, both in the UI and the handler; removing
a disabled button attribute cannot authorize writes. No ordinary review
requests write permission, creates recovery material or mutates a target.

Select a retained Configurator backup in **Restore**, verify it with B03, then
use **Models-only restore/apply review**. Confirm that the selected archive
was saved and reopened outside the radio/source and explicitly choose
**Pocket ELRS / EdgeTX v2.12.4**. The archive is read and inspected again;
its logical manifest, membership and payload digests must still match the
original inspection. Archived profile claims or copied verified flags do not
qualify it. Inspection cannot prove the archive's physical save location.

**Select current target read-only** is a separate user action on a supporting
Chromium browser on HTTPS/localhost. Its picker requests only `mode: "read"`.
The source and complete fresh target must both have qualified native Pocket
radio/model data, valid radio checksums, numbered slots **0..59** and a saved
numeric active slot that names an existing model. Missing, malformed, mixed,
oversized, ambiguous or unsupported native organization blocks review;
labels/color radios, legacy conversion, loose-file construction and automatic
repair are excluded. Browsers without native directory access can still
inspect the source backup and use existing offline-restore/download workflows.

The protected-context comparison requires complete Pocket calibration for
LH/LV/RV/RH/P1, hardware-control and registration data. It compares calibration,
pot/switch configuration, registration and captured protected hardware fields
without guessing absent values or truncating inspection. Missing data or a
mismatch blocks model restoration with **no override or radio-settings copy**.
Matching fingerprints are a conservative mismatch guard, **not physical-radio
authentication or hardware-equivalence proof**; an empty registration ID is
not a unique identity. An explicit operator declaration that the backup
belongs to this same physical radio is also required. Folder names, USB IDs
and matching checksums cannot replace that declaration. Unrelated radio
settings may differ and are never transferred.

Select source models individually for same-filename additions/replacements,
and separately select any target model-file deletions. Nothing is selected,
renumbered or deleted automatically. **Prepare models-only restore plan**
recaptures and checks the entire target against the reviewed baseline, then
shows exact operations, source/target names, digests, RF warnings and notes
association hints. Active-model deletion, including delete-all attempts, is
blocked until R03 can support the required active-reference settings change.
Replacing an active slot leaves the saved numeric slot unchanged.

Copied RF/module/receiver IDs remain exact: review potential conflicts,
omitted values and unknown compatibility rather than silently rebinding.
Source notes/checklists are **not copied**. All target notes, unselected
models, assets, unknown content, empty directories and `RADIO/radio.yml`
remain unchanged; name association does not establish sidecar ownership.
Review RF and retained notes/assets explicitly. A selected identical model
can be a no-op; no-op execution calls no writer or recovery-folder creation.

Source/archive/profile/retention changes release target selections and plans;
model/operator changes invalidate the prepared review. A cancelled picker
retains a previous target review, but accepting a new target releases the old
target/plan even if inspection then fails. Shared busy/cancel/stale/unmount
guards prevent overlapping or obsolete results. Closing target review
releases RAM state without changing files.

The internal synthetic-only execution boundary additionally requires explicit
write/recovery consent, RF/notes review and fresh private source/target/plan
provenance. It uses R01's full retained original backup, separate new offline
recovery folder, write-ahead journal, per-file readback and explicit
same-bound-target recovery after reload. The R01 partial-failure, binding-loss,
static-storage and non-atomicity limitations above still apply. There is no
public write-permission or recovery-start control in R02.

```sh
npm test -- tests/unit/ModelApply.test.ts tests/unit/ModelApplyUi.test.ts
npm test -- tests/unit/ModelApply.test.ts -t "requires explicit same-unit/retention declarations"
npm run test:smoke -- tests/smoke/model-apply.spec.ts --workers=1
npm run test:smoke -- tests/smoke/model-apply.spec.ts --project chromium --workers=1
```

Domain/component tests cover provenance, changed source/target baselines,
protected-context/operator checks, slot/active/RF/notes rules, cancellation,
invalidation and public blocking. Cross-browser source checks need no target
permission. Native Chromium cases use dedicated synthetic OPFS roots, actual
read-only picker options, preserved radio/notes/assets, add/replace/delete and
genuine page-reload R01 recovery; native cases explicitly skip other engines.
The Vite-built test harness is injected only into isolated Playwright pages,
not shipped as an app/debug write surface, and refuses unmarked targets.
No actual OS/source/radio files or hardware behavior are qualified by these
checks. Curated settings contain synthetic calibration: never deploy them.

### Protected radio-settings restore review (R03)

R03 adds a **separate read-only settings review** to the B03 Restore panel,
not a whole-radio settings copy or public write feature. The UI and public
handler remain hard-blocked until **R04 hardware qualification**. Private
execution/recovery checks use only synthetic memory or dedicated Chromium
OPFS targets; no actual OS/source/radio writes are qualified.

After B03 inspection, use **Protected radio-settings restore review**.
Confirm the archive was retained and reopened outside the radio/source, select
**Pocket ELRS / EdgeTX v2.12.4**, then use the separate
**Select settings target read-only** action. The archive is re-inspected and
must still match its logical manifest and payload digests. The native picker
requests only `mode: "read"` on supporting Chromium browsers on HTTPS/localhost;
source review never selects a target or asks for write permission.

R02 and R03 share genuine-backup/native Pocket qualification, complete protected
calibration/control/registration comparison and existing numeric active-model
membership checks. Missing/corrupt/unsupported contexts or protected mismatches
block without repair, overrides or calibration/hardware replacement.
Matching fingerprints remain **a mismatch guard, not physical authentication
or hardware equivalence**. The retained-backup and same-physical-radio operator
declarations are mandatory; saved profile claims, empty registration IDs,
folder names and USB identifiers cannot prove identity.

Nothing is selected automatically. The only supported settings choices are:

- **Restore source speaker volume** copies the backup's existing qualified
  `speakerVolume` into the target's existing scalar. Native steps are **-12..11**;
  the radio/Companion display offset is **+12**. Missing fields are not inserted.
  Broader radio settings remain opaque and unselected.
- **Optional existing target active-model slot** explicitly selects one of the
  target's current slots **0..59**. The source's saved active declaration is
  informational and is not copied automatically. A missing target model is
  never copied, invented or selected as a fallback.

**Prepare protected settings plan** recaptures and checks the complete target
against the reviewed baseline. Candidate bytes are rebuilt from the original
target, changing only selected existing `speakerVolume`/`currModel` scalar
ranges and the required radio CRC, then requalified. No whole-YAML
serialization, absent-field insertion, arbitrary replacement blob or source
radio-file copy is accepted. Target calibration, hardware/registration,
`currModelFilename`, unknown/unowned fields and every model, note, custom
asset and empty directory remain exact.

Review native before/after values, final active target membership, RF/receiver
warnings, unchanged calibration/hardware/content and baseline/candidate
digests. Active-model RF identities are not copied or rebound; compatibility
and safely inactive operation still need explicit review and later hardware
qualification. An identical selected value can produce a no-op, which creates
no recovery folder and calls no target writer.

This mode performs **no model membership changes** and does not unblock R02's
active-model deletion. Combined model/settings operations remain deferred.
Source/archive/profile/retention changes release the source-bound target and
plan; settings/operator changes invalidate the prepared review and
acknowledgements. Picker cancellation retains previous review, while an accepted
new target releases the old target/plan even if inspection fails. Shared
busy/cancel/stale/unmount gating prevents overlapping or obsolete results.
Closing review releases RAM data without changing files.

R01's generic version-1 file plans/recovery still reject all `RADIO/` mutations.
The specialized settings planner accepts only a genuine qualified source,
fresh matching target and supported settings choices; it reconstructs one
existing `RADIO/radio.yml` replacement. Its **version-2 recovery plan** records
the pinned profile and selected volume/active-slot policy. Reload inspection
replays that policy against the retained original target, checks target model
membership and requires exact payload equality before admitting continuation.
Unknown policy fields, broader/extra operations, protected/unowned payload
changes, altered/unanchored material and unknown current images block recovery.
An old version-1 plan cannot gain radio-write permission by changing its paths.

Private synthetic execution requires retained/same-unit/settings/RF/write/
recovery review plus a marked new `r03-test-UUID` OPFS target/recovery pair.
It uses R01's independent offline recovery folder, full original backup,
write-ahead intents, per-file/final readback and explicit same-bound-target
recovery after reload. All R01 partial-failure, binding-loss, static-storage and
non-atomicity limits still apply; there is no automatic rollback or public
write/recovery-start control. Synthetic calibration is never radio-deployable.

```sh
npm test -- tests/unit/RadioSettingsRestore.test.ts tests/unit/RadioSettingsRestoreUi.test.ts
npm test -- tests/unit/RadioSettingsRestore.test.ts -t "retains target calibration"
npm run test:smoke -- tests/smoke/radio-settings.spec.ts --workers=1
npm run test:smoke -- tests/smoke/radio-settings.spec.ts --project chromium --workers=1
```

Focused tests cover provenance, protected/missing/unsupported contexts, explicit
slot/field choices, fresh baselines, exact byte/CRC preservation, no-op,
cancellation, known-image recovery, forged/re-anchored policy/payloads and
independent public blocking. Cross-browser source review needs no target
permission. Native Chromium cases verify real read-only picker options,
synthetic settings readback with all models/assets intact and genuine
page-reload recovery; unsupported native engines explicitly skip. The shared
Vite-built harness is injected only into isolated Playwright pages, not shipped
as an app/debug write surface, and refuses ordinary/unmarked native targets.

### Hardware qualification preparation (R04)

[R04_HARDWARE_QUALIFICATION.md](R04_HARDWARE_QUALIFICATION.md) records the
unqualified candidate OS/browser matrix, operator/backup prerequisites,
model/settings preservation and reload checks, controlled interruption/recovery
cases, private evidence template and per-operation release criteria.

This is a **documentation-only kit**, not a bench runner or release. The current
app has no supported physical-write/recovery bench entry; positive trials
remain blocked pending a separately reviewed implementation and explicit
same-unit operator authorization. Do not bypass release checks or adapt the
synthetic harness to radio/OS handles. Keep real backups, calibration/identifiers
and raw evidence private outside this repository. Never deploy curated settings
with synthetic calibration. CI/OPFS/Companion results alone do not qualify radio
behavior; all public write gates remain unchanged.

### Qualified native reference selectors (C01)

C01 supplies a **Pocket ELRS / v2.12.4 reference foundation**, not an Inputs,
Mixes, Outputs, curve or telemetry editor. It reuses the existing qualified
native source/switch grammar and profile bounds without widening native export
or radio-write support. Profile-declared choices do **not** prove actual
hardware/control availability, named model definitions or RF compatibility.

In **Models**, explicitly select the Pocket context and inspect a model.
**Read-only native references** describes captured source/switch values and
retains unavailable values and curve/telemetry metadata as raw text.
This uses the existing bounded first-500-scalar detail view; a limit notice
does not hide the rows already captured. Display text is capped at 256
characters with a notice, while original raw values and file bytes stay intact.
Reference controls here are disabled and cannot edit the inspected model.
An unknown reference or unsupported document stays unqualified/read-only;
the inspector does not make it eligible for a draft.

In a qualified RAM model draft, every **existing** timer `swtch` field gains
**Timer N trigger: qualified native switch choices** alongside the original
raw-token input. Both edit the same pending text. Nothing is selected or
normalized automatically, absent fields receive no picker/default, and the
current legacy spelling is retained when unchanged. Selecting a different
choice is an explicit pending edit, not an applied command or source write.

| Family                     | Qualified native tokens and index meaning                                                                |
| -------------------------- | -------------------------------------------------------------------------------------------------------- |
| Controls / switch sources  | `Ail`, `Ele`, `Thr`, `Rud`, `P1`; `SA`..`SE`; optional `!` inversion                                     |
| Inputs / output channels   | `I0`..`I31`, `ch(0)`..`ch(31)`; zero-based native indices, displayed labels 1..32                        |
| Trainer / global variables | `tr(0)`..`tr(15)`, `gv(0)`..`gv(8)`; zero-based native indices, displayed labels 1..16 / 1..9            |
| Logical sources / switches | `ls(1)`..`ls(64)` versus `L1`..`L64`; one-based logical numbers, not interchangeable token forms         |
| Physical switches          | `SA`..`SE` positions `0`/`2`; middle position `1` only for declared `SB`/`SC`; optional `!` inversion    |
| Flight-mode switches       | `FM0`..`FM8`; zero-based indices with optional `!` inversion                                             |
| Constants / no reference   | Explicit `NONE`; source-only `MIN`/`MAX` represent -100/+100 percent; no inverted constant/NONE variants |

Indexed sources and logical references retain inversion. A captured switch's
single legacy backslash prefix remains raw rather than being silently removed.
Source/switch native units, index bases and percent-field source references
are distinguished; curve/telemetry IDs and units are **unqualified**, not
guessed from another board or a generic enum. Invalid/unknown current tokens
remain visible as unavailable; they never become `NONE`. Unsupported profile,
busy/read-only state or a forged non-catalog choice cannot emit a typed edit.
The retained raw input still supports explicit entry and normal validation.

Every model Apply button validates all pending name/timer/Inputs inputs
atomically. Timer selections preserve notes input, undo/redo history, dirty
source/profile/view guards and reviewed export invalidation. No-op keeps exact
original spelling/bytes. Native exports accept only the existing
name/timer/qualified Inputs whitelist and require the same notes/offline review.
The C02 slice below separately qualifies those existing Inputs fields. Broader Inputs/Mixes/Outputs editing
and curve/telemetry mapping remain future milestones; hardware
R04 qualification and public writes remain blocked.

```sh
npm test -- tests/unit/NativeReferenceOptions.test.ts tests/unit/NativeReferenceSelect.test.ts
npm test -- tests/unit/NativeReferenceOptions.test.ts -t "keeps an existing legacy spelling"
npm test -- tests/unit/ModelBrowser.test.ts tests/unit/TimerNotesUi.test.ts
npm run test:smoke -- tests/smoke/models.spec.ts --workers=1
```

Focused tests cover capability bounds, native IDs/inversion/index bases,
legacy/no-op/raw/unavailable handling, forced invalid/disabled selections,
bounded read-only inspection, timer atomic history/notes/export guards and
unchanged originals. Chromium, Firefox and WebKit exercise typed timer choices,
exact reviewed exports and read-only reference/download workflows; unrelated
native-picker/beforeunload limitations remain explicit skips.

### Read-only Inputs reference inventory (C02)

In **Models**, inspect a captured model and explicitly choose the Pocket
ELRS/v2.12.4 context. **Read-only Inputs reference inventory (captured original)**
lists recognized active channel declarations and Input references with exact
native paths, raw values, zero-based indices and inversion. Select an explicit
native Input to mark its recognized affected locations and show their count.
There is no automatic first selection, inferred definition/name/channel order,
renumbering proposal, edit, export, collection command or source/radio write.
This always describes the **captured original**, not pending or applied RAM
draft data; existing dirty/profile/model/source/busy guards remain unchanged.

Coverage is **always partial**, even when there are no unresolved rows:

- Recognized definitions are existing `expoData[N].chn` declarations with a
  canonical index 0..31, explicit active mode 1..3 and a supported Inputs source.
  Multiple active lines for the same native Input remain separate locations.
- Recognized reference paths are existing C01 `srcRaw`, `weight` and `offset`
  scalar fields in bounded ordered `expoData`/`mixData` sequences of mappings.
  Source-valued weights/offsets use the shared source decoder, not numeric
  literals. `expoData.srcRaw` excludes virtual Inputs, matching its existing
  source context; Inputs percent references retain qualified virtual Inputs.
  `I0`..`I31` and inverted forms identify native indices, not display names,
  physical controls or row positions.
- Logical-switch references use the separately pinned function-dependent
  source operand classification below.
- Diff/Expo parameter references use the separately pinned source-number
  context below, not a generic curve-ID mapping.
- Model special-function references use the separately pinned function/mode
  source positions below, never arbitrary action parameters.
- Input names, other curve/function contexts, unknown logical-switch functions,
  heli, telemetry, scripts and every other path remain unclassified.
  Their source-like text is not guessed into a reference by token alone.
  Missing definitions or zero recognized references do not prove absence,
  unused Inputs, complete impact coverage or runtime/hardware availability.

The pinned Companion source at
`def35ad324896b45d6607d4778536b1bc5360d20`,
`companion/src/firmwares/modeldata.cpp` (`updateAllReferences`,
`updateReference`, `updateSourceNumRef`, `updateCurveRef`) and `modeldata.h`
(`updateSourceRef`, `updateSourceIntRef`) confirms that virtual-Input updates
also inspect source-valued Inputs/mix weights and offsets, Diff/Expo parameters
and additional function-dependent operands. `companion/src/modeledit/inputs.cpp`
separately changes channel declarations and names when inserting/deleting an
Input. This inspector deliberately implements only the existing-codec subset
and separately pinned logical-switch and Diff/Expo parameter source contexts;
it neither reproduces those updates nor claims complete Companion parity.

The panel reuses the browser's first-500-scalar capture; retained rows remain
visible at the cap. Known non-scalar fields and invalid/unavailable tokens are
explicitly unresolved, unsupported collections remain unmapped, and unsupported
version/profile/kind/structure cannot acquire Input identities. Text exceeding
256 characters is visibly display-truncated while the underlying raw values
and original bytes remain intact. The inventory never grants edit eligibility.
Full C02/reference updates, custom curves and R04 physical writes remain pending.

**Logical-switch source operands are read-only.** Native `logicalSw` must be
a bounded numbered mapping with canonical zero-based string slots 0..63,
not a sequence or guessed one-based numbering. Source-function rows require explicit
scalar `func` and `def`; no missing function/operand defaults are created.
Pinned Companion `logicalswitchdata.h/.cpp`,
`edgetx/yaml_logicalswitchdata.cpp` and `edgetx/yaml_modeldata.cpp` define the
function families, exact `FUNC_*` tokens and comma-separated `def` encoding:

| Pinned functions                                                                                                                  | Input-source operands in `def`                                  |
| --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `FUNC_VEQUAL`, `FUNC_VALMOSTEQUAL`, `FUNC_VPOS`, `FUNC_VNEG`, `FUNC_APOS`, `FUNC_ANEG`, `FUNC_DIFFEGREATER`, `FUNC_ADIFFEGREATER` | First operand only; second is a numeric threshold               |
| `FUNC_EQUAL`, `FUNC_GREATER`, `FUNC_LESS`                                                                                         | First and second operands                                       |
| `FUNC_NONE`, `FUNC_AND`, `FUNC_OR`, `FUNC_XOR`, `FUNC_STICKY`, `FUNC_EDGE`, `FUNC_TIMER`                                          | None; disabled, switch or timing operands are not Input sources |

References retain the **entire original `def` scalar**, exact source operand
text, raw function token and a separate one-based operand number at the real
native path. For example, `def: "I0,!I0"` under `FUNC_EQUAL` yields two
recognized source locations at `["logicalSw","0","def"]`, not fabricated YAML
child paths; both count independently for native I0 and retain inversion.
Repeated locations have distinct UI keys. Existing native source decoders
provide the Input identity; no `NativeEdit` field or export ownership is added.

Only two explicit single-line operands are inspected for source functions.
Unknown/missing functions, unavailable source tokens, missing/non-scalar fields,
malformed arity, multiline or comma-bearing Lua source forms remain explicitly
unclassified. A recognized source operand can remain visible alongside an
unresolved other operand. A nonnumeric threshold stays unresolved and is
**never** interpreted as another Input reference. Switch/timer operands and
`andsw` are never mapped as sources, even when their text resembles `I0`.
Functions absent from the native lookup table are not guessed from C++ enum
values. No logical function, threshold unit/range, timing or firmware behavior
is evaluated; all other coverage and write gates remain unchanged.

**Diff/Expo parameter sources are read-only.** Recognize only
`expoData[N].curve.value` / `mixData[N].curve.value` under explicit canonical
`curve.type: 0` (Diff) or `1` (Expo), in the existing bounded ordered native
sequences and matching profile/version context. The panel retains the real
value path, raw source token, raw type, native Input index and inversion, and
labels the specific Diff/Expo source-parameter context. No Input is selected
automatically; affected counts still describe only captured originals.

Pinned Companion `curvereference.h/.cpp`, `sourcenumref.h/.cpp`,
`edgetx/yaml_mixdata.cpp` and `edgetx/yaml_expodata.cpp` establish numeric
type encoding and shared source-number value conversion. The already pinned
`modeldata.cpp` `updateCurveRef` updates source-number references only for
Diff/Expo. `SourceNumRef` distinguishes literal/source encoding and excludes
NONE because it is ambiguous with literal zero; the inspector retains `NONE`
as unresolved rather than inventing a zero/default or Input reference.

Bare numeric parameters, including potential numeric source encodings, are
retained **without decoding them into Input IDs**. Function/custom/noncanonical/
unknown types, missing/non-scalar parameters and unavailable or malformed
symbolic sources remain raw/unclassified. No normalization, integer-prefix
conversion, generic curve ID/unit mapping, source/GVar evaluation or firmware
simulation is added. Recognizing a parameter source does not permit changing
it in the existing literal curve editor, preview or change plans. Their math,
source-bound outputs, collection ownership and all write gates remain unchanged;
coverage is still partial even when no unresolved rows are present.

**Model special-function sources are read-only.** Native `customFn` requires
a canonical zero-based string-keyed mapping of slots 0..63, explicit scalar
`func`/`def` fields, matching model/profile/version context and complete
single-line definitions. Pinned Companion `constants.h`,
`customfunctiondata.h/.cpp`, `edgetx/yaml_customfunctiondata.cpp`,
`yaml_modeldata.cpp` and the shared `CustomFunctions` capability define the
64-slot model bound and exact function/mode source roles. A stored slot or
recognized source does not prove physical function/control availability.

| Function / mode                     | Complete native `def`            | Source position |
| ----------------------------------- | -------------------------------- | --------------- |
| `VOLUME`, `BACKLIGHT`               | `source,enable`                  | Operand 1       |
| `PLAY_VALUE`                        | `source,enable,repeat`           | Operand 1       |
| `ADJUST_GVAR` with `Src` / `SrcRaw` | `targetGV,mode,parameter,enable` | Operand 3       |

Adjust-GVar target indices must be explicit canonical 0..8; they are not
Input IDs. `Cst`, `IncDec`, `GVar` and unknown modes, other actions/enum forms,
numeric/switch/file/script/enable/repeat parameters and global/radio functions
remain unclassified. Only the function-declared source position uses existing
symbolic Input decoding, retaining inversion. Bare numeric source encodings
never become Input IDs, and no action or imported script is executed.

The panel retains the entire original `def`, exact source operand, one-based
position and raw function/mode at the real `["customFn","N","def"]` path.
Enable/repeat syntax is inspected without evaluating state: flags require
explicit 0/1, and PLAY_VALUE repeats use `1x`, `!1x` or integer text. A known
source may remain visible beside unresolved flag/repeat text. Missing/non-scalar/
unknown/malformed/multiline/Lua comma-bearing forms stay raw. The inspector
does not reproduce Companion's legacy omitted-enable/repeat defaults.
Switch state, enable/repeat behavior, functions, GVars and hardware are never
evaluated; no special-function editor, NativeEdit/export/collection ownership,
renumbering or source/radio release is added.

```sh
npm test -- tests/unit/ModelInputReferences.test.ts tests/unit/ModelInputReferencesUi.test.ts
npm test -- tests/unit/ModelInputReferences.test.ts -t "matches native index identity and inversion"
npm test -- tests/unit/ModelInputReferences.test.ts -t "keeps both source operands of FUNC_EQUAL"
npm test -- tests/unit/ModelInputReferences.test.ts -t "recognizes only canonical expoData.*type 0"
npm test -- tests/unit/ModelInputReferences.test.ts -t "recognizes only declared VOLUME special-function"
npm run test:smoke -- tests/smoke/models.spec.ts --workers=1
```

### Existing-line Inputs editing and offline export (C02)

This is a **bounded existing-line C02 slice**, not the complete ordered Inputs
milestone or a general model exporter. In a qualified Pocket ELRS/v2.12.4 model draft,
**Existing Inputs (RAM draft)** reviews the captured `expoData` sequence.
Only existing `srcRaw`, `weight`, `offset`, `swtch` and `flightModes` scalars
can change. Curves, channel assignments, line order, modes, trim, scale, names
and all unowned bytes remain exact. No insertion, copy/move/delete, renumbering,
default creation, hidden source-change trim/scale reset or simulation is added.
The separate line draft below has its own source-bound structural output
boundary; it does not widen scalar ownership or add mixed editing.

The sequence must contain 1..64 existing mappings, with active modes 1..3 and
captured channels 0..31 in nondecreasing native order. No AETR or other channel
order is invented from the selected profile. Missing, invalid, map, oversized,
unsupported source or out-of-order structures stay read-only; the existing
codec can reject the model before a draft starts. Missing editable fields remain
explicit and are never inserted. Other qualified name/timer workflows are not
widened or silently repaired.

The source/switch pickers reuse C01 with pinned **Inputs source context**:
input sources exclude `NONE` and virtual `I0`..`I31` references, while the
already qualified control/channel/trainer/logical/GVar families retain native
meaning. Weight/offset accept literal **-100..100 percent** or qualified native
source references; their source context excludes `NONE` but can include virtual
Inputs. Telemetry, scripts, trims and other unqualified mappings are not guessed.
Profile-declared grammar still does not prove actual model/hardware availability.
These filters follow the pinned
[Companion Inputs dialog](https://github.com/EdgeTX/edgetx/blob/def35ad324896b45d6607d4778536b1bc5360d20/companion/src/modeledit/expodialog.cpp)
and [source groups](https://github.com/EdgeTX/edgetx/blob/def35ad324896b45d6607d4778536b1bc5360d20/companion/src/firmwares/rawsource.h).

The activation switch retains the existing native switch grammar. Flight-mode
masks are exactly nine ordered binary characters: **1 disables the mode**,
with FM0 first. Raw field entry remains available; invalid text, unsupported
references and malformed masks are rejected without padding, truncation or
`NONE` fallback. Curves/trim/scale are displayed as retained raw metadata, not
qualified for new editing or automatic source-change side effects.

**Apply Inputs to RAM draft** and both existing model Apply buttons validate
all pending name/timer/Inputs fields atomically. They preserve notes input,
100-step history, redo/no-op behavior, root dirty/busy/discard guards and original
downloads. Undo/reset/discard restores the last validated values or original
bytes; no filesystem or radio write occurs.

**Applied, qualified existing Inputs edits are included in reviewed native
model/model-notes/Companion output and reversible RAM collection commits.**
The shared source-based export boundary uses the same strict atomic
name/timer/Inputs validator as the RAM editor. Only existing supported
`srcRaw`, `weight`, `offset`, `swtch` and `flightModes` paths are admitted;
channels, order, modes, curves, trim, scale, line names and other fields remain
unowned and unchanged. No arbitrary replacement model bytes are trusted.

**Pending or invalid model/notes text still blocks preparation, download and
collection commits.** Any model/notes/context/review change releases prepared
output and acknowledgements. Apply all valid text or explicitly discard it,
then review notes and the new empty offline destination before preparing and
separately downloading. Collection commits require their own review and idle
state, preserve existing collection commands, and remain reversible in RAM.
No partial output may silently omit Inputs edits; no source/radio write is
enabled, and downloading never clears dirty state or confirms saving.

```sh
npm test -- tests/unit/ModelInputs.test.ts tests/unit/ModelInputsUi.test.ts
npm test -- tests/unit/ModelInputs.test.ts -t "patches only selected existing scalars"
npm run test:smoke -- tests/smoke/models.spec.ts --workers=1
npm run inputs:fixtures
npm run inputs:compare -- "/absolute/path/to/private-exports"
npm test -- tests/unit/ModelInputQualification.test.ts tests/unit/ModelInputVerificationCli.test.ts
npm test -- tests/unit/ModelInputQualification.test.ts -t "rejects same-channel reorderings"
npm test -- tests/unit/ModelNameExport.test.ts tests/unit/ModelBundle.test.ts tests/unit/CompanionEtx.test.ts tests/unit/ModelLifecycle.test.ts
npm run test:smoke -- tests/smoke/models.spec.ts tests/smoke/companion-etx.spec.ts tests/smoke/model-lifecycle.spec.ts --workers=1
```

Run `inputs:fixtures` **after browser tests**, which clear ignored `test-results`.
The script verifies curated fingerprints, exercises the actual RAM engine and
creates four baseline/edited native/Companion-origin `.etx` candidates plus
model YAML and `expected.json` under `test-results/c02-inputs/`.
The public native export engine must produce exactly the already-qualified RAM
candidate bytes before any case is emitted. Channel/order/curve/trim/scale metadata
stays exact. Edited cases include line-0
source Ele, 75 percent weight, -10 offset, SB0 activation, FM2-disabled mask,
and line-1 `gv(0)` weight reference. These are **generated candidates, not
actual Companion reexports or proof of compatibility**.

Never deploy these files: radio settings contain synthetic calibration and
cleared identities. Qualification still requires actual Companion **2.12.4**
opening without warnings, matching ordered channel/source/rate/activation and
preserved metadata display, and real model reexports retained privately outside
the repository. Save each actual model reexport under its corresponding name:

| Candidate opened in Companion   | Private model reexport filename                  |
| ------------------------------- | ------------------------------------------------ |
| `native-inputs-baseline.etx`    | `native-inputs-baseline-companion-export.yml`    |
| `native-inputs-edited.etx`      | `native-inputs-edited-companion-export.yml`      |
| `companion-inputs-baseline.etx` | `companion-inputs-baseline-companion-export.yml` |
| `companion-inputs-edited.etx`   | `companion-inputs-edited-companion-export.yml`   |

`inputs:compare` accepts one **absolute directory outside the repository**,
including resolved symlink targets. It reads only these four named regular
files, at most **1 MiB each**, with changed-file detection; it does not scan
other files, modify either side, upload data or use a network. Expected bytes
are regenerated from fingerprint-checked fixtures and the actual RAM engine,
never trusted from `expected.json` or existing generated candidates.

Comparison checks ordered Inputs/line counts, existing qualified typed values,
exact flight-mode masks and preserved channel/mode/curve/trim/scale/name context.
The rest of the model's fields, unknown data and container shapes must also
remain semantically exact; YAML formatting and mapping-key order may differ.
Missing/extra fields or rows, reordered lines, unsupported/malformed documents,
unexpected normalization and changed unowned context fail explicitly with a
case/field diagnostic and nonzero exit.

There is one **explicit comparison-only exception**, policy
`pocket-2.12.4-inputs-paired-corpus-v1`. The two native-origin cases may match
either their strict original expected form or the **complete corresponding
reviewed Companion-origin form**. Both expected model byte fingerprints must
match the policy's baseline/edited SHA-256 pins, regenerated through the actual
RAM engine; private output and `expected.json` cannot choose a reference.
The paired corpus differs only at ten non-Inputs paths: added empty
`header.bitmap`/`header.labels`, four `mixData[0..3].curve` mappings
(`type: 0`, `value: 0`), removed `view: 0`, and added exact `swashR`, `varioData`
and `hatsMode` context. Those complete shapes come from the fingerprinted
Companion fixture, not guessed defaults. Partial combinations, different values
and unrelated changes still fail. The command reports whether each case used
strict comparison or this named policy. No actual file or generated candidate
is normalized, repaired or rewritten; the strict core comparator and app
export ownership are unchanged.

**A passing data comparison does not authenticate Companion origin.** Copied
generated YAML can pass the same check and is not actual reexport evidence.
Record the human opening/display checks separately. The four cases have now
passed operator-confirmed Companion **2.12.4** opening/display checks and actual
private model reexport comparison: the two Companion-origin cases matched
strictly, and both native-origin cases matched the exact reviewed paired form.
The separate export-ownership review now admits only the five supported existing
Inputs fields and proves the public output engine retains all four qualified
case payloads exactly. Generating cases, comparing synthetic data or passing CI
alone cannot widen this ownership or qualify a physical radio.

Focused domain/UI and Chromium/Firefox/WebKit checks cover standalone Inputs
commands, atomic failure, contextual sources, bounds/masks, byte/order
preservation, notes/history/root guards, complete reviewed native/bundle/Companion
output, reversible collection commits, pending/invalid-text blocking and unchanged
original downloads. **The full C02 milestone remains pending** for broader
ordered-line/curve operations. Repeat matching-Companion
qualification when changing this boundary. R04 hardware qualification and
public radio writes remain blocked.

### Same-channel Inputs line drafts and reviewed output (C02)

In **Models**, select the explicit Pocket/v2.12.4 context, inspect a qualified
model, then choose **Start RAM-only Inputs line draft**. This is a separate,
exclusive draft, not mixed scalar/structural editing.
Choose an existing line and a command, independently review it, then apply one
RAM command. No line or operation is selected automatically.

Only **duplicate adjacent**, **move up/down within the captured channel**, and
**delete while retaining another line for that channel** are supported.
Channels and native references are not renumbered; no blank/default insertion,
cross-channel move, curve editing or firmware simulation is included. Each
retained/copied line keeps its exact source fragment, including unknown fields.
Deleting a selected line removes that entire fragment; every other model byte,
channel declaration, notes and captured original remains unchanged.

The engine uses exact source/CST fragments of a supported `expoData` block
sequence, not whole-model serialization. Consistent block-mapping indentation
and newline-terminated lines are required. Flow Inputs sequences/line mappings, ambiguous leading
trivia, unsupported context and unterminated fragments remain explicitly
read-only; no formatting repair or defaults are inferred. Every candidate is
reinspected under the existing native/Inputs bounds: **1 MiB and 1..64 lines**.
Metadata display caps at 256 characters with an explicit notice; source data
is never truncated. Internal row IDs and captured-origin indices are RAM
bookkeeping, not native identities or physical-radio evidence.

History retains **100 undo steps**, reports discarded steps and always permits
exact baseline reset. Rejected/byte-identical commands preserve history and
redo. Pending operation text counts as unsaved, blocks undo/redo and joins
model/profile/view/close discard guards; busy/cancel/stale work cannot publish
a replacement draft. Closing/resetting returns to the captured original,
not a partially exported experiment.

**Reviewed native model YAML, genuine existing Companion ETX output and
reversible RAM collection commits include the validated line changes.** Output
is reconstructed from the captured original and a final sequence of captured
line origins, not arbitrary replacement bytes or transient session IDs.
An exact source-byte certificate rejects stale plans; fixed channel order and
every originally captured channel must remain represented. Plans remain valid
after undo/redo/reset and discarded undo history. Names/filenames, radio settings,
notes/assets and all unrelated model bytes stay unchanged.

Under **Reviewed Inputs line output**, resolve pending commands, independently
review line order/counts and the new empty offline destination, then prepare and
download separately. Source/context/plan/review changes release prepared bytes
and acknowledgements; cancel/stale/busy work cannot publish success. ETX no-op
retains the entire original archive; edited stored ZIP metadata may change while
unedited member bytes remain exact. Downloads never clear dirty state or confirm
saving. No new notes editing or model-notes ZIP behavior is included.

In **Model lifecycle**, choose **Edit selected collection Inputs lines**,
apply the line commands and independently review **Apply reviewed Inputs lines
to collection**. This commits one source-bound RAM command, preserving earlier
collection commands and notes; native collection export is still separate.
Unreviewed/pending/busy or stale-source plans are rejected without partial output.
The scalar workflow remains separate and unchanged. Source/radio writes,
broader editing and R04 release remain blocked.

```sh
npm test -- tests/unit/ModelInputLines.test.ts tests/unit/ModelInputLinesUi.test.ts
npm test -- tests/unit/ModelInputLines.test.ts -t "moves distinct same-channel lines"
npm run test:smoke -- tests/smoke/input-lines.spec.ts --workers=1
npm run inputs:lines:fixtures
npm run inputs:lines:compare -- "/absolute/path/to/private-exports"
npm test -- tests/unit/ModelInputLinesVerificationCli.test.ts tests/unit/ModelInputVerificationCli.test.ts
npm test -- tests/unit/ModelInputLineExport.test.ts tests/unit/InputLineExportUi.test.ts tests/unit/CompanionEtx.test.ts tests/unit/ModelLifecycle.test.ts
```

Generate cases **after browser tests**. The command verifies the reviewed
native/Companion corpus fingerprints and exercises the actual RAM engine,
writing eight baseline/duplicate/move/delete `.etx`/YAML cases and `expected.json`
under ignored `test-results/c02-input-lines/`. The meaningful move case derives
a duplicate with five already-supported scalar edits in a separate test-only
RAM source; it is not a combined app workflow or a channel remap. Delete cases
prove exact duplicate/delete recovery. The prior eight scalar-case payloads
remain unchanged.

These contain synthetic calibration/identifiers: **never deploy them**.
All eight cases have passed operator-confirmed Companion **2.12.4**
opening/display checks and actual private model reexport comparison. The four
Companion-origin models matched strictly. The four native-origin models matched
the complete corresponding reviewed Companion forms under the explicit
`pocket-2.12.4-input-lines-paired-corpus-v1` policy. Independent baseline/
duplicate/move/delete expected model SHA-256 pins bind exactly the same ten
non-Inputs metadata differences described above; partial combinations, changed
Inputs, reordered/dropped lines and other unexpected data still fail.

`inputs:lines:compare` regenerates all eight expectations from the fingerprinted
corpus and actual RAM engines, never trusting generated files or `expected.json`
as authority. It shares the scalar command's read-only private I/O: only the eight
named regular YAML files in an absolute outside-repository directory, **1 MiB
each**, contained symlink targets and actual file/namespace-change checks.
It does not scan, upload, use a network, rewrite either side or infer defaults.
Each case reports strict or the named complete paired form; failures return
nonzero with bounded case/field diagnostics, not private model values.

**Data comparison cannot authenticate Companion origin.** Copied generated
YAML can pass; the operator's actual opening/display and reexport evidence
remains separate. The separate ownership review now admits only source-bound
same-channel projection output and proves public native model bytes equal all
eight qualified RAM cases. Broader ordered/reference/curve coverage and hardware
release remain pending. `inputs:compare` continues to
handle only the original four scalar cases; the full C02 milestone is unfinished.

### Captured-channel Inputs reassignment and reviewed output

The Inputs line draft also offers **move to another captured channel in RAM**.
Choose a line whose current channel retains another line, choose an explicit
already captured target, independently review and apply. The selected line is
appended to the target group; only its existing `chn` token and position change.
Every originally captured channel remains represented. No new channel, channel-ID/
reference renumbering, defaults, curve editing or radio/source write is added.

**Source-bound captured-channel plans have a separately reviewed offline
model/Companion output and reversible RAM collection boundary.** Each plan carries
the exact original-byte certificate, captured origin order and, when needed, one
explicit final target per retained/copied line. Legacy origin-only plans retain
their existing same-channel behavior. Projection reconstructs only original
fragments and the existing qualified `chn` token, never arbitrary replacement
bytes or an origin projection that omits an included reassignment. Targets must
already be captured; every original channel stays represented in nondecreasing
order, within 1..64 lines and 1 MiB, with full native Inputs reinspection.

The draft's plan must reproduce its complete current bytes exactly. Output and
collection commits require separate complete-plan review; neither the RAM command
review nor data comparison alone authorizes them. Pending target/review changes
invalidate prepared bytes and acknowledgements. Undo/reset and return restore
exact captured tokens, including quoted spelling. Names/filenames, radio settings,
notes/assets, every unedited ETX member and original captures remain unchanged.
No-op genuine ETX output retains the complete original archive. Collection commands
revalidate the current model source and preserve earlier frames and undo/redo.
History, source certificates, immutable originals and root discard/busy/stale
guards remain authoritative. This is not firmware simulation or hardware evidence.

```sh
npm test -- tests/unit/ModelInputChannels.test.ts tests/unit/ModelInputLinesUi.test.ts
npm test -- tests/unit/ModelInputChannels.test.ts -t "changes only the selected channel token"
npm run test:smoke -- tests/smoke/input-lines.spec.ts --workers=1
npm run inputs:channels:fixtures
npm run inputs:channels:compare -- "/absolute/path/to/private-exports"
npm test -- tests/unit/ModelInputChannelsVerificationCli.test.ts
npm test -- tests/unit/ModelInputChannelsVerificationCli.test.ts -t "builds strict expectations"
```

Generate cases after browser tests. Eight fingerprinted native/Companion
baseline/duplicate/moved/restored snapshots and expectations are written under
ignored `test-results/c02-input-channels/`. They contain synthetic calibration
and must never be deployed. The moved case has channels I1, I2, I2, I3, I4:
the copied Ail line follows the existing Ele line in I2. Returning it to I1
restores the exact duplicate snapshot. All 40 scalar/line/channel YAML and ETX
payloads remain unchanged; scalar/line comparison behavior is unchanged.

All eight channel cases passed actual private model reexport comparison, with
separate operator-confirmed Companion **2.12.4** opening/display checks.
The four Companion-origin cases matched strictly; the four native cases matched
the complete corresponding Companion forms under the explicit
`pocket-2.12.4-input-channels-paired-corpus-v1` policy. Independent literal
baseline/duplicate/moved/restored expected model SHA-256 pairs bind exactly
the reviewed ten non-Inputs metadata differences described above. Partial
combinations, changed channels, target-group reordering, dropped lines, changed
source/rates/conditions and other unexpected metadata still fail.

`inputs:channels:compare` builds all eight expectations fresh from the
fingerprinted corpus and actual RAM engine. Generated YAML/ETX and `expected.json`
are never authority. The unchanged whole-model/ordered-Inputs comparator and
shared private I/O read only the eight named regular YAML files in an absolute
outside-repository directory, capped at **1 MiB each**, with contained symlink
targets and file/namespace-change checks. There are no scans, network requests,
uploads, candidate/reexport writes or inferred defaults. Each case reports strict
or the named complete paired form; failures return nonzero with bounded case/
field diagnostics, not private model values.

**Data equality cannot authenticate Companion origin or replace human checks.**
Copied generated YAML can pass. The separately reviewed source-based output
engine now reproduces all eight qualified channel RAM model payloads exactly
before generation or comparison; this is independent of comparison-policy
acceptance. Only bounded captured-origin/target projection has offline output
and RAM collection ownership. Source/radio writes, channel-ID/reference
renumbering, new channels/default insertion, curve mapping and hardware
qualification remain blocked. Broader C02 coverage remains pending.

### Existing Inputs curve parameters and reviewed output (C02)

Under **Models**, explicitly select Pocket ELRS / v2.12.4, inspect a qualified
model and choose **Start RAM-only Inputs curve draft**. This separate mode cannot
coexist with scalar or line drafts. Applied literal curve pairs now have separately
reviewed source-bound offline output and reversible RAM collection ownership.
The existing scalar/line output APIs remain unchanged; no partial output may
silently omit a curve change.

At pinned EdgeTX source commit `def35ad324896b45d6607d4778536b1bc5360d20`,
Companion `curvereference.h/.cpp`, `yaml_mixdata.cpp` and firmware
`myeeprom.h`, `curves.h/.cpp` agree on native types: **0 Diff**, **1 Expo**,
**2 built-in function**, **3 custom**. Pocket belongs to Companion's Inputs
Diff/Expo-capable family (`boards.h`, `opentxinterface.cpp`).
Only existing literal Diff/Expo values **-100..100** and function codes
**0 none/identity, 1 x>0, 2 x<0, 3 |x|, 4 f>0, 5 f<0, 6 |f|** are editable here.
Source/GVar references, custom/unknown types, missing pairs and multiline scalar
forms remain visibly read-only, without inferred defaults or reference mapping.

Choose a captured editable line, type and value explicitly and review the pair
before applying to RAM. Nothing is selected automatically. Changing type clears
pending value rather than applying Companion's implicit default. The engine
patches only the two original scalar spans in block/flow mappings, retaining
comments, formatting, CRLF/UTF-8, unknown curve metadata, sources/rates/conditions,
channels/order and every other model byte. Returning to original values restores
their exact token spelling. Candidates stay within **1 MiB** and are reinspected
against native and ordered Inputs context before changing 100-step bounded history.
Rejected/no-op commands preserve redo; undo/redo/reset and pending/root/profile/
busy/cancel/stale/read guards preserve immutable originals.

**Read-only applied curve previews** are available after explicitly selecting a
supported existing line in the curve draft or collection curve editor. No line is
selected automatically. The SVG and native-value table use the **applied RAM pair**,
not pending type/value text; apply, undo and redo update the preview, and reset or
unsupported/custom/source pairs remove it. Previewing does not edit data or clear
dirty state, and does not change scalar/line/curve/export/collection ownership.

The new Configurator view uses pinned `def35ad324896b45d6607d4778536b1bc5360d20`
firmware math: `radio/src/mixer.cpp` `expou`/`expo`, `radio/src/curves.cpp`
`applyCurve`, and the RESX/nearest-coefficient rounding helpers in `edgetx.h`/
`edgetx_helpers.h`. Only **non-extended Expo** and literal Diff/Expo -100..100 or
function 0..6 are represented. Every native integer input -1024..1024 and allowed
parameter was checked against the compiled pinned functions (**838,041 results**)
using a literal-only adapter, not a full firmware build or source/GVar evaluator.
Diff keeps C++ truncation and Expo keeps each integer shift and coefficient
rounding; a floating-point cubic is not an equivalent replacement.

Axes show curve-only output (%) against input (%), with **67 native samples**
(step 32 plus -1/0/+1). Connecting lines are a sampled display, not continuous
simulation. Built-in step jumps are split rather than interpolated: pinned
`f<0` returns -1024 below zero, and `|f|` returns -1024 **at zero** and +1024 only
above zero. Native anchor values remain visible in the accessible table.
Companion `curvereference.cpp` only shows an image for nonzero custom references;
these literal plots are new Configurator views, not claimed Companion screenshots.

**Curve math is not firmware simulation:** weights/offsets, source/GVar references,
activation modes/switches, trims, ordered line combination, mixes, outputs, custom
points and physical/hardware behavior are not evaluated. Out-of-domain inputs or
unsupported pairs are rejected, never extrapolated or given an identity fallback.

After browser tests, `npm run inputs:curves:fixtures` generates eight **TEST-ONLY**
native/Companion baseline, Expo 25, Diff -30 and function 3 YAML/ETX snapshots in
ignored `test-results/c02-input-curves/`. Their model changes equal exactly the
two original scalar patches and their saved radio member is unchanged.
`expected.json` lists later private reexport names:
`{native|companion}-curves-{baseline|expo25|diff-minus30|function3}-companion-export.yml`.
These snapshots contain synthetic calibration/identifiers: **never deploy them**.
All eight cases have now passed operator-confirmed Companion 2.12.4
opening/display checks and actual private model reexport comparison. The four
native-origin cases matched the complete pinned paired-corpus policy; the four
Companion-origin cases matched strictly. The comparator is available:

```sh
npm run inputs:curves:compare -- "/absolute/path/to/private-exports"
```

It regenerates all eight expectations from the fingerprinted corpus and actual
RAM engine, never generated YAML/ETX or `expected.json`. Shared private I/O reads
only the eight named regular YAML reexports in an explicit absolute directory
outside the repository, capped at **1 MiB each**, with contained symlink targets
and before/after file/namespace checks. Comparison makes no scans, network
requests, uploads or writes to either side.

The unchanged whole-model/ordered Inputs comparator checks curve scalars,
sources/rates/conditions, sequence order/count and all retained context, without
defaults, repairs or field exceptions. Companion-origin cases must match strictly.
Native cases may also match only the **complete** corresponding fingerprinted
Companion form under `pocket-2.12.4-input-curves-paired-corpus-v1`.
Literal independent baseline/Expo25/Diff-30/function3 model SHA-256 pairs bind
exactly the same ten non-Inputs metadata differences; partial combinations,
changed curve parameters or unrelated data fail. Each passing case reports
strict or the named paired policy; failures return nonzero with bounded
case/path diagnostics, not private model values. All 56 prior scalar/line/channel/
curve YAML/ETX payloads remain unchanged.

**Data equality does not authenticate Companion origin or confirm displayed
behavior:** copied generated YAML can pass. Synthetic comparator tests do not
replace actual private reexports and separate operator opening/display checks,
both of which have now been supplied and recorded for these eight cases.
This evidence applies only to the named case pairs, not broader curve behavior
or hardware qualification.

The separately reviewed output boundary reconstructs a complete final curve
plan from an **exact original-byte certificate** and explicit existing literal
type/value pairs. Indices must be unique and strictly increasing; stale sources,
missing/custom/source/unknown pairs, invalid values, size/context failures and
arbitrary replacement bytes are rejected. No NativeEdit or scalar/line ownership
is widened. The plan remains valid after reset, bounded history or discarded
redo branches, and must project to the complete current RAM model bytes.

Under **Reviewed Inputs curve output**, resolve pending text, independently review
the complete pair plan and offline destination, then prepare and separately
download one native model YAML or a genuine Companion ETX document. Keep the
existing filename/name and save away from source/radio/SD in a new empty offline
folder, rejecting overwrite prompts. No notes bundle or other scalar editing is
included. Exact model/whole-archive no-op and every unedited member remain intact;
edited ZIP metadata/compression may change. Source/profile/plan/revision/pending/
review changes invalidate prepared bytes and acknowledgements. Busy/cancel/stale/
root guards remain authoritative; downloading never clears dirty state.

In **Model lifecycle**, choose **Edit selected collection Inputs curves**,
apply the explicit pair commands and independently review **Apply reviewed Inputs
curves to collection**. Only the same complete source-bound plan is committed
to RAM; earlier collection frames, names, radio data and notes/assets are retained.
The command is reversible, rejects stale reapplication atomically and cannot
emit a partial plan or arbitrary model replacement.

Before generation or comparison, the public source-reconstructed model must
equal all eight qualified RAM curve case payloads byte-for-byte. All 56 prior
scalar/line/channel/curve YAML/ETX fingerprints remain unchanged. Data comparison
alone never grants other ownership or hardware release; this separate review
enables only existing source-bound literal curve pairs.

```sh
npm test -- tests/unit/ModelInputCurveExport.test.ts tests/unit/InputCurveExportUi.test.ts
npm run test:smoke -- tests/smoke/input-curves.spec.ts tests/smoke/companion-etx.spec.ts tests/smoke/model-lifecycle.spec.ts --workers=1
```

Custom points/graphs, firmware simulation, insertion/defaults, reference
renumbering, source/radio writes and R04 release remain blocked. Full C02 is
unfinished; prior qualified scalar/line/channel output remains unchanged.

### New/default Inputs insertion in RAM (C02)

Under **Models**, explicitly select Pocket ELRS / v2.12.4, inspect a qualified
model and choose **Start RAM-only Inputs insertion draft**. This separate mode
appends only into an **already captured channel**, with an explicit qualified
Inputs source and independent review. Nothing is selected automatically. It does
not add channels, renumber input names/references, copy/move/delete existing lines
or default missing original fields. Only complete **source-bound offline output
and reversible RAM collection commands** are available; existing scalar/line/curve
workflows and ownership are unchanged.

At pinned `def35ad324896b45d6607d4778536b1bc5360d20`, Companion
`input_data.h` clears new line fields to zero and defines `INPUT_MODE_BOTH = 3`;
`modeledit/inputs.cpp` sets mode 3 and weight 100 after ordered insertion;
`firmwares/edgetx/yaml_expodata.cpp` writes all fields, including empty name.
This slice deliberately uses **Companion new-line defaults**: mode 3, weight 100,
scale/offset 0, switch NONE, nine zero disabled-flight-mode bits, **Diff type 0/
value 0**, trimSource 0 and empty name. A qualified source is explicitly supplied;
the cleared NONE source is never a fallback.

Pocket firmware `gui/common/stdlcd/model_inputs.cpp` instead initializes
**Expo type 1** and finds a source through channel-order/hardware availability.
That dynamic behavior is not reproduced or inferred from file format, channel,
AETR order or a filename. Trim behavior and physical source availability are not
simulated or authenticated.

The shared `modelInputLineSource.ts` preserves exact supported block-sequence/
mapping CST fragments. The insertion engine adds a new default fragment at the
selected captured group's end while retaining every original line, unknown field,
comment, UTF-8/CRLF byte and every other model byte. Native channels, input names
and references stay unchanged; displayed line indices necessarily shift.
Missing/ambiguous/flow/unqualified/BOM-prefixed originals remain read-only.
Preflight **1..64 lines / 1 MiB actual UTF-8** and native/ordered Inputs reinspection
precede immutable bounded history changes. Rejected commands preserve redo;
undo/redo/reset retain exact originals. Pending/root/profile/source/busy/cancel/
stale/read guards remain authoritative. Never emit a partial old-origin plan or
output that could omit a new line.

The domain exposes **source-certified complete insertion projection**:
`plan()` captures a defensive exact-original byte certificate and a frozen
canonical final list of `{channel, source}` insertions, not command history.
`project(plan)` starts from every original fragment in original order and rebuilds
new lines only through the same Companion-default factory used by append.
Multiple insertions retain same-channel source order. Source/list/count/channel/
order/context and actual UTF-8 size guards reject stale or invalid plans before
any history changes. Projection is pure; complete saved plans survive reset or
discarded redo branches, and an empty plan reproduces the exact original.
No replacement bytes, field overrides, new channels or reference renumbering
are accepted. A derived plan must reproduce the **complete** current RAM model.
Existing scalar/line/curve and NativeEdit APIs remain unchanged.

`modelInputInsertionExport.ts` reconstructs from the freshly read captured model,
preserves its name and numbered filename, then hashes original and output bytes.
In the browser, independently review **every** new line/default/source and all
retained data, then acknowledge a new empty offline destination away from source/
radio/SD and overwrite prompts. **Prepare Inputs insertion output** only prepares
RAM bytes; **Download Inputs insertion output** requests a browser download.
Saving, destination and final filename remain unconfirmed; the draft stays unsaved.
Pending choices block preparation/download. Source/plan/revision/profile changes
release prepared bytes and acknowledgements; busy/cancel/stale work cannot publish
late results.

Native file workspaces download one model YAML, not a full backup or notes bundle.
Genuine captured Companion documents reuse the existing qualification/finalizer
to produce a native ETX archive with every unedited member exact. No-op keeps the
**original archive bytes**, including compression; edited ZIP metadata/compression
may change. Forged archive flags, foreign members and stale source plans fail.

Under **Model lifecycle**, choose **Insert lines in selected collection Inputs**.
This exclusive leaf editor has a separate complete-plan acknowledgement and
**Apply reviewed Inputs insertions to collection**, not standalone output controls.
The validated current-model command reuses source reconstruction and collection
history, preserving earlier commands, slots/active selection, radio data and
notes/assets. Undo/redo/reset are reversible; stale, unreviewed or cancelled
commands do not consume history, and a no-op preserves redo. Collection archive
preparation/download still requires its own review and offline acknowledgement.
No mixed scalar/line/curve/insertion session, arbitrary replacement data, notes
editing/bundle or source/radio ownership is added.

After browser tests, `npm run inputs:insertions:fixtures` generates eight
**TEST-ONLY** native/Companion baseline, first-channel (explicit Ele), last-channel
(explicit Ail) and restored YAML/ETX snapshots in ignored
`test-results/c02-input-insertions/`. Original model fields and saved radio bytes
are retained. The shared generator/comparison builder requires each source-certified
plan and public source-reconstructed output to reproduce its entire RAM snapshot
through a fresh original-bound draft.
`expected.json` lists later private reexport names:
`{native|companion}-insertions-{baseline|first-channel|last-channel|restored}-companion-export.yml`.
These contain synthetic calibration/identifiers: **never deploy them**.
All eight insertion cases have now passed operator-confirmed Companion 2.12.4
opening/display checks and actual private model reexport comparison. The four
native-origin cases matched the complete pinned paired-corpus policy; the four
Companion-origin cases matched strictly. The comparator is available:

```sh
npm run inputs:insertions:compare -- "/absolute/path/to/private-exports"
```

It builds all eight expectations fresh from the fingerprinted corpus and actual
RAM insertion engine, never generated YAML/ETX or `expected.json`. Shared private
I/O reads only the eight named regular YAMLs in an explicit absolute directory
outside the repository, capped at **1 MiB each**, with contained symlink targets
and before/after file/namespace checks. No scans, network, uploads or writes to
either side are performed.

The unchanged whole-model/ordered Inputs comparator checks new and retained
line counts/order/channels, all fields/defaults, input names/references and
unrelated scalar/container context without normalization, repairs or defaults.
Companion-origin cases must match strictly. Native cases may also match only
the **complete** corresponding pinned Companion form under
`pocket-2.12.4-input-insertions-paired-corpus-v1`. Literal independently verified
baseline/first-channel/last-channel/restored model SHA-256 pairs bind exactly
the same ten non-Inputs metadata differences; partial combinations, changed
new/retained lines, missing fields or unrelated data fail. Passing cases report
strict or the named policy; failures return nonzero with bounded case/path
diagnostics, not private values. All 72 prior scalar/line/channel/curve/insertion
YAML/ETX payloads remain unchanged.

**Data equality cannot authenticate Companion origin or confirm displayed
behavior:** copied generated cases can pass. Synthetic checks do not replace
actual named private reexports and separate operator opening/display confirmation,
both of which have now been supplied and recorded for these eight insertion cases.
This evidence applies only to the named pairs, not broader insertion behavior or
hardware qualification. Separately reviewed insertion output/collection ownership
is limited to the exact-source/final-channel-source projection above; comparison
alone does not grant broader ownership or hardware release.

Custom points/graphs, simulation, reference renumbering and source/radio/R04
writes remain blocked. Full C02 is unfinished.

### Existing Mixes fields and reviewed offline output (C03 foundation)

In **Models**, explicitly choose **Pocket ELRS / v2.12.4**, inspect a
qualified captured model and choose **Start RAM-only Mixes draft**. This mode
is separate from name/timer/Inputs/notes and structural drafts. Select a captured
mix line explicitly; no line, output channel or source is chosen automatically.

Only six **existing** `mixData[N]` scalar fields are editable: `srcRaw`,
`weight`, `offset`, `swtch`, `flightModes` and `mltpx`. The existing F04 native
codec supplies the grammar and limits: literal weight/offset **-500..500**
percent or qualified native source tokens; nine disabled-flight-mode bits with
FM0 first; and native multiplex tokens **ADD / MUL / REPL**. Mix sources may
reference virtual Inputs. Empty/NONE sources and NONE percent references are
not active editable lines; unknown references are never corrected or evaluated.
Source grammar does not establish actual model/control/hardware availability.

Require a qualified native sequence of **1..64 mappings**, complete captured
bytes within **1 MiB**, and a captured canonical output channel **0..31** for
each editable line. Keep the captured order exactly, even between different
output channels: no sorting, channel reassignment, insertion, copy, move or
deletion. Missing optional fields stay absent/read-only. Unsupported native
documents cannot start a draft; unavailable lines cannot be repaired into
editable ones. Trims, warnings, names, delay/speed values and precision, curves,
unknown metadata and every unowned byte remain unchanged.

**Apply pending Mixes fields to RAM** validates every pending field atomically
through a narrow wrapper over the existing scalar draft engine. Invalid commands
retain text and valid RAM bytes/history. Undo/redo use bounded 100-step history;
semantic no-ops preserve original scalar spelling and redo, and reset restores
the immutable original byte-for-byte. Pending text joins root/profile/model/
close discard guards and blocks selection/history changes; busy, cancellation,
stale reads and unmount cannot publish late results.

**This is the six-existing-field part of C03, not hardware qualification.**
Only independently reviewed complete source-bound Mixes plans have offline
model/Companion output and reversible RAM collection ownership below. Existing
name/timer/Inputs export whitelists remain unchanged. Reference-update plans,
mixing graphs/evaluation, firmware simulation and source/radio writes remain
disabled. The separate workbench below prepares multiplex ordering, trim,
timing and copy/move/delete fixture/oracle coverage. Actual Companion evidence
and complete source-bound output for those operations are now qualified below.

#### Test-only Mixes Companion verification cases

Run `npm run mixes:fixtures` **after browser tests** (which clear `test-results/`).
The new `test-results/c03-mixes/` directory contains ten named native YAML files,
ten minimal two-member test ETX ZIPs and `expected.json`. Each origin (`native`
and `companion`) has five variants:

| Case suffix    | Explicit change to captured mix line 0               |
| -------------- | ---------------------------------------------------- |
| `baseline`     | No changes; exact original model bytes               |
| `rates-source` | Source `!I1`, weight `75`, offset `-12`              |
| `conditions`   | Switch `!SB0`, disabled-flight-mode bits `100000001` |
| `multiply`     | Native multiplex `MUL`                               |
| `replace`      | Native multiplex `REPL`                              |

Cases are built from the fingerprinted public corpus through the RAM editor,
independently checked against only the intended original scalar-span patches.
Channels, every retained line and unowned bytes remain exact; each test ZIP
contains the unchanged corresponding `RADIO/radio.yml` and edited
`MODELS/model07.yml`. These ZIPs are **test-only** and are not byte-preserving copies of a complete
original Companion archive. Public source-bound model output must reproduce
each complete qualified RAM payload before any case is generated or compared.
**Synthetic calibration/identifiers: never deploy these cases onto a radio.**

Open all ten snapshots offline with **Companion 2.12.4** and check the first
mix's source, rates, switch, disabled modes and ADD/MUL/REPL display, alongside
unchanged line count/order/channels, trim, timing, curves, names and other fields.
Retain the actual model reexports privately **outside the repository** as
`<origin>-mixes-<suffix>-companion-export.yml`; supply that directory explicitly
before any private-file inspection. No directory is selected or scanned
automatically.

`npm run mixes:compare -- "/absolute/path/to/private-exports"` reconstructs all
expectations in memory from fresh fingerprinted originals, not generated
candidate files or `expected.json`. It reuses strict complete-model typed
comparison, including the corpus's ordered Inputs context, and bounded private
I/O: ten exact named regular files, at most 1 MiB each, contained symlinks and
file/namespace-change checks. It reads only, returning nonzero with bounded
case/path diagnostics on missing/changed/unsupported data.
There is one **comparison-only exception**:
`pocket-2.12.4-mixes-paired-corpus-v1`. Each native-origin case may match either
its strict original expected model or the **complete corresponding Companion
model**. Independently derived literal SHA-256 pairs bind both freshly
reconstructed expectations for all five variants; generated files, private
reexports and `expected.json` cannot choose the reference.
The complete counterpart differs at the same ten grouped paths documented for
the earlier Inputs policy: empty bitmap/labels, four explicit zero curve
mappings, removed `view`, and exact `swashR`/`varioData`/`hatsMode` context.
These are complete fingerprinted shapes, not assumed defaults or globally
equivalent firmware settings. Partial combinations, wrong cases, changed
sources/rates/conditions/multiplex/channels/order and unrelated data still fail.
Companion-origin cases must match strictly. The command reports strict or the
named policy; no private file, candidate or general strict comparator is modified.

Synthetic equality can pass for copied generated candidates; it cannot
authenticate Companion origin, replace separate operator opening/display
confirmation, prove firmware mixing/order/timing behavior or qualify hardware.
**All ten actual named model reexports now pass data comparison**: five
native-origin cases use the complete pinned policy and five Companion-origin
cases pass strictly. The operator separately confirmed **Companion 2.12.4
opening and field-display checks for all ten cases**: the first mix's
source/rates, activation switch/disabled modes and ADD/MUL/REPL, plus unchanged
channels/order, trim, timing, curves and names. The corrected conditions
filename is present. This qualification covers only the named ten snapshots,
**not general firmware mixing/order/timing behavior or physical hardware**.
The source-bound output/collection boundary below is limited to complete plans
that reproduce those qualified model payloads. Comparison alone does not grant
broader editing, reference updates, simulation or source/radio writes.

#### Source-certified Mixes RAM plans

As a separate RAM-only foundation, `createMixDraft().plan()` now captures a
defensive exact-original-byte certificate and every final existing six-field
edit, in canonical line/field order. It is not a command-history replay or a
replacement model. Bounded/discarded undo history cannot omit earlier final
changes; the complete plan must reproduce the entire current RAM model.

Pure `project(plan)` reconstructs from the immutable original using the same
qualified existing-field validator and scalar draft engine. Reject stale
certificates, duplicate/unordered/noncanonical paths, missing/read-only/unowned
fields, invalid values and oversized native candidates. Projection does not
mutate the caller's RAM bytes/history, and a retained plan still projects after
reset or redo-branch discard. Equal/reverted fields preserve original spelling.
Test tooling requires fresh-source projection and public native output to
reproduce all ten complete case payloads exactly. This adds no profile/grammar,
structural Mixes, reference-renumbering, radio-write or broader ownership.

#### Independently reviewed Mixes output and collection commits

In the standalone Mixes draft, resolve all pending text, then review the
**complete Mixes output plan**, including every final edit across every line,
and separately acknowledge a new empty offline destination away from the
source/radio/SD. **Prepare Mixes output** reconstructs and hashes from captured
originals before **Download Mixes output** becomes available. A loose model
produces only its unchanged numbered `model00.yml` through `model99.yml`
filename and model name, not a notes bundle or full backup.

For a genuine captured Companion document, the same review prepares an ETX
using the shared archive admission/finalization boundary. No-op retains the
exact whole original archive. On edits, every unedited model, radio member,
note, opaque asset and empty directory remains exact; compression/timestamps/
container metadata may change. Copied workspace flags, foreign members,
unsupported organization, stale certificates or incomplete captures cannot
gain output eligibility.

In **Model lifecycle**, select **Edit selected collection Mixes**. This mode
hides standalone output and other leaf editors. After applying all pending
fields to RAM, independently review the **complete Mixes collection plan**
and choose **Apply reviewed Mixes to collection**. The command reconstructs
against the current collection model's exact bytes, retaining earlier collection
commands, names/filenames, slots/active selection, radio data and notes/assets.
Undo/redo/reset are reversible; rejected, cancelled, stale and no-op commands
do not consume history or discard a redo branch. The existing separately
reviewed native collection archive output includes committed Mixes changes.

Changes to source/profile/plan/revision/pending text invalidate prepared output
and acknowledgements. Runtime busy, cancellation, stale-read and unmount guards
prevent late publication or premature shared-busy release. Downloads never mark
a draft saved: browser saving, destination and final filename are unconfirmed.
Digests provide integrity, not hardware identity, authenticity or permission
to deploy the output. No source/radio write, notes editing/bundle, mixed
scalar/Inputs/Mixes session, structural edit or hardware release is added.

Focused single tests:

```sh
npm test -- tests/unit/ModelMixesVerificationCli.test.ts -t "accepts only the complete pinned corresponding Companion form"
npm test -- tests/unit/ModelMixes.test.ts -t "projects every final field across lines"
npm test -- tests/unit/ModelMixExport.test.ts tests/unit/MixExportUi.test.ts
npm test -- tests/unit/ModelLifecycle.test.ts -t "commits complete current-source Mixes plans"
npm run test:smoke -- tests/smoke/mixes.spec.ts tests/smoke/companion-etx.spec.ts tests/smoke/model-lifecycle.spec.ts --workers=1
```

#### Qualified trim, timing and ordered Mixes workbench (C03)

In the qualified **Models** browser, choose **Start RAM Mixes
workbench** instead of the six-field draft. This exclusive mode requires an
already ordered block sequence of 1..64 active, qualified captured mix mappings.
It never sorts or repairs an unsupported source. The existing six-field editor
continues to preserve its original captured order without this extra sorting
precondition.

Select a line and command explicitly, enter all required values, then review
the complete command before applying it to RAM:

- **Trim:** existing `carryTrim` 0 means Yes; 1 means No. Missing, non-scalar
  or other captured values stay read-only.
- **Delay/speed:** each complete existing group requires precision plus both
  up/down raw values **0..250**. Precision 0 means **0.1 seconds/tick**; 1 means
  **0.01 seconds/tick**. The UI shows seconds but accepts integer raw ticks,
  avoiding floating-point conversion. It never silently rescales ticks when
  precision changes; an incomplete or unsupported group remains read-only.
- **Duplicate:** copy the entire current line immediately after itself,
  including edited trim/timing, multiplex, names, comments and unknown metadata.
  **Up/down** swaps same-channel lines; at a channel boundary it changes the
  selected native destination by one without swapping across channels.
- **Explicit copy/move:** choose a native target **0..31 (CH1..CH32)** and append
  the complete line to that channel group. Empty destinations are allowed;
  source availability, references and hardware behavior are not inferred.
  Moving to the current channel is a byte-preserving no-op.
  **Delete** may remove a channel's last line or every line. An empty collection
  is an explicit YAML sequence, never null/default repair or reference remapping.

Lossless original fragments and owned existing scalar spans preserve all other
bytes, CRLF and original spelling on revert. Every command validates the complete
candidate against the qualified native context, 64-line/1-MiB limits and expected
channel/order boundaries before publication. Undo/redo is bounded to 100 steps;
failed commands and semantic no-ops retain redo. Reset restores the immutable
original exactly. Pending commands participate in root/profile/model/close
discard guards, prevent line/history changes and invalidate review. Busy,
cancellation, stale-source/profile and unmount guards remain authoritative.

**Only separately reviewed complete source-bound plans can be exported or
committed to a RAM collection.** The six-field writer is unchanged; workbench
bytes cannot be handed to it as a replacement model. There is no blank/default
insertion, reference renumbering, source/radio write or mixing/firmware simulation.
C03 is implemented for this qualified Pocket / v2.12.4 existing-record scope,
not other profiles or hardware deployment.

As an independent RAM-only prerequisite, `plan()` binds defensive exact original
bytes to the complete final ordered origin/channel list and all final existing
trim/timing changes. It never trusts replacement model bytes or transient
command IDs. Pure `project(plan)` reconstructs from immutable captured fragments
using the same owned-field validation and native/size/count/order boundaries;
the complete plan must reproduce every RAM byte even after bounded/discarded
history, reset or redo-branch replacement. Missing/unsupported groups cannot
gain defaults through a plan, and unowned fields or stale certificates fail.
No-op/reverted values retain original spelling; deleting every line has an
explicit empty final list. The source certificate alone cannot establish
Companion origin or qualify an unsupported model; it is never accepted by the
old six-field writer.

In the standalone workbench, resolve pending commands, independently review
**every final origin/destination and trim/timing value**, and acknowledge a new
empty offline destination away from source/radio/SD. **Prepare Mixes workbench
output** reconstructs and hashes the exact source-bound model before
**Download Mixes workbench output** becomes available. Keep the existing numbered
filename and model name. A genuine captured Companion document produces ETX:
whole original archive on no-op, every unedited model/radio/note/asset/directory
exact on edits; ZIP metadata/compression may change.

In **Model lifecycle**, choose **Edit selected collection Mixes workbench**.
Standalone output is hidden. Independently review the **complete collection plan**
before **Apply reviewed Mixes workbench to collection**. Reconstruction uses the
current model's exact bytes, preserving earlier scalar/Inputs/Mixes commands,
slots/active model, names, radio data and notes/assets. Undo/redo/reset remain
reversible, including complete deletion; failed/cancelled/stale/no-op commands
do not consume history or discard redo. The usual separately reviewed collection
archive includes all committed changes.

Pending/source/profile/plan/revision changes invalidate prepared output and
acknowledgements. Busy/cancel/stale/unmount/root guards remain authoritative.
Download never clears dirty state or confirms saving, destination or final
filename. No notes bundle, mixed leaf editor or source/radio/hardware release.

Run `npm run mixes:workbench:fixtures` **after browser tests**, which clear
`test-results/`. The ignored `test-results/c03-mixes-workbench/` directory contains
**26 test-only native YAML/minimal ETX cases**, plus `expected.json`. Both public
native and Companion sources are size/hash checked against the reviewed corpus.
Each synthetic seed sets the second mix to MUL and third to REPL using independently
checked existing scalar spans. A separate complete-model semantic oracle checks
all workbench operations, including unchanged non-Mixes data and radio bytes.
Fresh-source complete RAM-plan projection and public native output must both equal every case exactly;
`expected.json` records its final source-bound lines for independent review.
No actual Companion reexport or hardware evidence is generated.

Open all 26 ETX cases **offline in Companion 2.12.4**. Each origin has these suffixes:

| Suffix                          | Required display/ordering check                                           |
| ------------------------------- | ------------------------------------------------------------------------- |
| `baseline`                      | Four captured channels, ADD/MUL/REPL/ADD and unchanged values             |
| `trim-no`                       | First mix trim No; all other values unchanged                             |
| `timing-coarse`                 | First mix delay 25.0/0.1 s, speed 0.1/25.0 s                              |
| `timing-fine`                   | First mix delay 2.50/0.01 s, speed 0.01/2.50 s                            |
| `duplicate`                     | Complete second mix copied after itself, five lines                       |
| `order-add-mul-repl`            | First channel has ADD, MUL, REPL in that order                            |
| `order-add-repl-mul`            | First channel has ADD, REPL, MUL in that order                            |
| `boundary-up` / `boundary-down` | Selected destination changes by one; lines do not swap across channels    |
| `copy-last` / `move-last`       | Complete first mix copied/moved to CH32; five/four lines                  |
| `delete-line` / `delete-all`    | Selected line removed / no remaining mix lines; references not renumbered |

Keep all models as
`<origin>-mix-workbench-<suffix>-companion-export.yml` in a private directory
outside the repository and explicitly supply that directory to
`npm run mixes:workbench:compare -- "/absolute/path/to/private-exports"`.
The comparator reconstructs expectations from fingerprint-checked public sources
and commands, never generated output or a mutable manifest. Compare the entire
model strictly; native cases may alternatively match only their **complete
corresponding Companion-fixture case**, not selected normalized/ignored fields.
Partial metadata changes, wrong cases, changed trim/timing/order/count/channels
and unrelated changes fail. Private files are read-only and bounded.

The comparison-only `empty-mixData-omission-v1` rule is limited to the exact
`delete-all` cases: an expected empty sequence may be omitted by Companion.
The remaining entire model still compares strictly against its freshly built
expected case (or complete native/Companion counterpart). Nonempty collections,
null/map replacements, other cases and unrelated metadata changes fail.
This rule changes neither RAM bytes nor application export ownership.

**Data equality cannot authenticate Companion origin or confirm its UI display.**
All 26 actual reexports now pass using the corrected exact filenames: thirteen
native cases match their complete pinned Companion counterparts (one with the
empty-key rule), twelve Companion cases compare strictly and the remaining
Companion empty-delete case uses the narrow rule. The operator separately
confirmed Companion 2.12.4 opening and all documented display/order checks.
The pinned serializer adds `mixData` only for nonempty MixData records, explaining
the two omitted-key cases without ignoring any other metadata.
This evidence is limited to these snapshots, not firmware evaluation or hardware.
All five older Inputs payload generators were refreshed after browser cleanup;
all 72 prior YAML/ETX payload fingerprints remain byte-for-byte unchanged.
Synthetic copies exercise the comparator, not qualification.
The source semantics are pinned to EdgeTX `def35ad`: Companion `mixerdialog`
trim/timing controls and `mixes.cpp` copy/delete/`gm_moveMix`, plus native MixData
storage and timing precision. This is not a firmware evaluation oracle.

Focused checks (the existing Mixes browser spec covers both exclusive modes):

```sh
npm test -- tests/unit/ModelMixWorkbench.test.ts tests/unit/ModelMixWorkbenchUi.test.ts
npm test -- tests/unit/ModelMixWorkbench.test.ts -t "preserves complete edited copies"
npm test -- tests/unit/ModelMixWorkbench.test.ts -t "certifies every final line"
npm test -- tests/unit/ModelMixWorkbenchVerificationCli.test.ts -t "generates full independent oracles"
npm test -- tests/unit/ModelMixWorkbenchQualification.test.ts
npm test -- tests/unit/ModelMixExport.test.ts tests/unit/MixExportUi.test.ts
npm test -- tests/unit/ModelLifecycle.test.ts -t "commits complete workbench origins"
npm run test:smoke -- tests/smoke/mixes.spec.ts --workers=1
```

### Source-certified Outputs editing and reviewed output (C04)

C04 adds a separate **Outputs RAM** workbench for the existing Pocket ELRS /
EdgeTX 2.12.4 format context. It does not identify a radio or qualify hardware.
Choose a channel explicitly; selecting an omitted channel does not insert it.
Existing editable rows require a canonical ascending sparse block `limitData`
mapping with native keys **0..31 (CH1..CH32)** and all eight captured scalar
fields. Sequences, flow/null containers, incomplete rows, missing/invalid root
`extendedLimits`, GVar-valued limits/subtrim and unsupported names/curve contexts
remain read-only rather than being repaired or normalized.

An omitted container or channel may be **explicitly materialized in RAM** with
a reviewed complete default record. These defaults are pinned to the native
YAML loader's zero-initialization, not inferred from missing fixture data:
minimum -100%, maximum +100%, subtrim 0%, center 1500 us, normal direction,
default subtrim mode, empty name and no curve. Other omitted channels remain
omitted. This is a structural command, never an automatic side effect of
selection or an export permission. Sources without a final newline, including
the genuine curated Companion model, use a qualified root-entry insertion
boundary: the original last scalar, comments and missing EOF newline remain
unchanged instead of being repaired.

The native and Companion source oracles are independently pinned to
`def35ad324896b45d6607d4778536b1bc5360d20`. Endpoint YAML values are shifted
integers, not percentages:

| Field       | Display from native YAML integer `n` | Normal native range | Extended native range |
| ----------- | ------------------------------------ | ------------------- | --------------------- |
| `min`       | `(n - 1000) / 10 %`                  | 0..1000             | -500..1000            |
| `max`       | `(n + 1000) / 10 %`                  | -1000..0            | -1000..500            |
| `offset`    | Subtrim `n / 10 %`                   | -1000..1000         | Unchanged             |
| `ppmCenter` | Absolute center `1500 + n` us        | -500..500           | Unchanged             |

Percent entry must be on the exact **0.1%** grid; center entry uses whole
microseconds. Finer values, exponents, overflow and unsupported grammar are
rejected, never silently rounded. Alternative relative PPM-us displays are
not an editing oracle or the absolute center field.
`revert` uses 0 normal / 1 inverted; `symetrical` is the exact serialized
spelling of **Linear Subtrim** and uses 0/1. Names are at most four ASCII bytes
from letters, digits, spaces and `_-,.`; no truncation or Unicode sanitization.
Curve references are signed integers, not Input/Mix curve objects. This initial
checkpoint admits None (`0`) only; nonzero/custom/GVar contexts remain
unqualified, and no C05 curve objects are created.

Stage explicit per-channel changes and any model-global Extended change, review
the complete proposed command, then apply it atomically to RAM. Disabling
Extended rejects remaining out-of-normal or unknowable endpoints unless every
needed correction is explicitly included in the reviewed final command.
**Never silently clamp unrelated channels.** This deliberately stronger
application policy differs from Pocket's flag-only toggle and Companion's
numeric clamping. There is no invented constraint requiring subtrim to lie
between the stored endpoints: narrow travel with a larger subtrim is allowed,
as are both endpoints at zero; center is independent.

Immutable originals and exact scalar/block fragments preserve comments, line
endings, unknown data and unrelated channels. Bounded undo/redo retains 100
steps; rejected commands and byte-identical no-ops preserve redo. Reset restores
the exact original bytes. Pending text and staged commands participate in
model/profile/view/source/close/unload guards and must be applied or explicitly
discarded before history movement. In **Model lifecycle**, choose **Edit selected
collection Outputs RAM** to inspect the current model's exact bytes.
Discarding that leaf workbench retains earlier collection frames.

The complete source-bound plan includes every final changed or materialized row
and any changed global Extended flag, not just retained command labels. A fresh
independent `project(plan)` must reproduce the **entire** RAM model after bounded
history, undo/redo/reset and reversion. Defensive original bytes, profile,
provenance, shape and native constraints reject stale/foreign/unowned plans.
Generic NativeEdit/scalar ownership remains unchanged.

Only separately reviewed **complete exact-source plans** can prepare Outputs
offline output or become collection commands. `modelOutputsExport.ts` projects
from immutable source bytes through the same native/shape/range validators,
preserves the captured model header and numbered filename, and reuses fresh
capture/path/size/hash/cancellation guards. Replacement model blobs, partial
command history and stale/foreign certificates are never accepted.

In the standalone workbench, resolve pending/staged commands, independently
review every final changed/materialized row and global Extended flag, then
acknowledge a new empty offline destination away from the source/radio/SD card.
Preparation and download are separate actions. A loose native source produces
YAML; a genuine captured Companion workspace produces ETX without a fallback.
No-op ETX output retains the exact whole original archive. Edits replace only
the selected model; every other model/radio/note/asset/directory remains exact.
ZIP compression/metadata can change.

Collection mode hides standalone output and separately reviews the full applied
plan before `modelLifecycle.editOutputs` reconstructs against the **current**
selected model bytes. Earlier rename/move/notes/Input/Mixes frames, identity,
slot, active selection and radio/assets remain intact. One changed plan is one
reversible atomic frame; rejected/cancelled/stale/no-op commands preserve redo.
Leaf discard retains earlier collection frames, and exporting the collection
does not clear dirty state.

Source/workspace/file/profile/plan/revision/pending/review changes invalidate
prepared bytes and acknowledgements. Busy/cancel/stale/unmount and root guards
remain authoritative. Download never confirms saving, destination, retention
or final filename and never clears the draft's dirty state. Nonzero curves/GVars,
source/radio apply, calibration, automatic tuning, simulation and hardware
release remain closed.

Run `npm run outputs:fixtures` **after browser tests**, which clear
`test-results/`. The ignored `test-results/c04-outputs/` handoff contains
**16 test-only native YAML/minimal ETX cases** and independent expected-state review:
eight suffixes each for `native` and `companion`.
Fresh public native/Companion sources and independent seed fingerprints are
checked; a separate pure projection and public native output must both equal
every complete RAM snapshot.
Cases cover explicit first/last channels, names/direction/subtrim mode, normal
limits, zero endpoints, center/subtrim boundaries, narrow travel, Extended
boundaries and complete disable corrections. Positive seeds are nonzero:
native serialization can omit an all-zero row, while Companion's explicit
curve-CUSTOM-zero state can retain it. No generic empty-Output exception is used.

Open the generated ETX cases **offline in Companion 2.12.4**, select the intended
Pocket format and included model, and verify every documented channel/value/
mode/global flag. Check percent values in the detailed Output controls, not a
rounded radio overview. In the table, each row tuple is **name; min/max%;
subtrim%; absolute center us; revert/symetrical**. Flags 0/1 mean normal/inverted
and default/linear subtrim respectively; every present row has `curve: 0`.

| Suffix                         | CH1                                   | CH32                                 | Extended final |
| ------------------------------ | ------------------------------------- | ------------------------------------ | -------------- |
| `insert-first`                 | FST1; -100.0/+100.0; +3.7; 1500; 0/0  | Omitted                              | 0              |
| `insert-last`                  | Omitted                               | LAST; -100.0/+100.0; +0.1; 1500; 0/0 | 0              |
| `names-direction-mode`         | DIR1; -90.1/+86.3; +3.7; 1517; 0/0    | REV.; -100.0/+100.0; +0.1; 1500; 1/1 | 0              |
| `normal-bounds`                | C04; -100.0/+100.0; -100.0; 1000; 1/1 | LAST; -100.0/+100.0; +0.1; 1500; 0/0 | 0              |
| `normal-zero-center-subtrim`   | C04; 0.0/0.0; +100.0; 2000; 1/1       | LAST; -100.0/+100.0; +0.1; 1500; 0/0 | 0              |
| `narrow-travel-subtrim`        | C04; -10.0/+10.0; +20.0; 1517; 1/1    | LAST; -100.0/+100.0; +0.1; 1500; 0/0 | 0              |
| `extended-bounds`              | C04; -150.0/+150.0; +3.7; 1517; 1/1   | LAST; -125.0/+130.0; +0.1; 1500; 0/0 | 1              |
| `disable-extended-corrections` | C04; -100.0/+100.0; +3.7; 1517; 1/1   | LAST; -100.0/+100.0; +0.1; 1500; 0/0 | 0              |

CH2..CH31 remain omitted. The last case starts with Extended enabled and the
outward endpoint values from `extended-bounds`, then corrects **both channels
and the flag atomically**. Subtrim +20% outside the narrow +/-10% interval is
intentional and source-valid, not a condition to silently clamp.

Each stem is `<origin>-outputs-<suffix>`: open its `.etx` and retain the exact
`<stem>-companion-export.yml` model reexport in an explicitly
supplied private directory outside the repository, then run
`npm run outputs:compare -- "/absolute/path/to/private-exports"`.
Comparison reconstructs fresh whole-model expectations, never treating mutable
generated files or `expected.json` as authority. Private inputs are bounded
and read-only; no directory scanning, rewriting, default normalization or
unrelated-field ignoring is authorized. Native cases may match only their
complete corresponding pinned Companion case, not a hybrid model.
**Data equality alone cannot authenticate origin, confirm UI display or grant
writer/hardware permission.** Synthetic cases remain test-only and contain
synthetic calibration; never deploy them to a radio.

The completed qualified integration passes 225 focused domain/UI/tooling/root
regression tests and the full 863-test unit suite.
The affected Models/Mixes/Companion/lifecycle/Outputs workflows pass in Chromium,
Firefox and WebKit: 107 passes, including all 18 Outputs cases, and four
existing unsupported skips. Types, build, full-repository lint and formatting
checks pass. Scoped read-only review found no significant correctness issues.
These checks alone do not grant Companion origin or hardware qualification.

The operator separately confirmed opening/display checks for all 16 models.
All 16 named actual reexports now match after the operator corrected two
filenames: eight native cases through their complete pinned Companion
counterparts and eight Companion cases strictly. No private directory scans,
guessed alternatives, renames, case substitutions or normalization exceptions
were used. Actual-case and separate opening/display evidence is complete for
this numeric/None-curve Pocket scope. Source certificates and comparison alone
do not grant broader ownership; the separate native/genuine ETX and collection
adapters require complete-source reconstruction and independent final-plan review.
This C04 numeric/None-curve Pocket scope is implemented; other profiles,
nonzero/custom curves, GVars and source/radio/hardware release remain closed.

```sh
npm test -- tests/unit/ModelOutputs.test.ts tests/unit/ModelOutputsUi.test.ts
npm test -- tests/unit/ModelOutputs.test.ts
npm test -- tests/unit/ModelOutputsVerificationCli.test.ts
npm test -- tests/unit/ModelOutputsVerificationCli.test.ts \
  -t "generates exactly 16 full-model, complete-plan, raw RAM and minimal ETX cases"
npm test -- tests/unit/ModelOutputsExport.test.ts tests/unit/OutputsExportUi.test.ts
npm test -- tests/unit/ModelOutputsExport.test.ts -t "reconstructs every final materialized channel"
npm test -- tests/unit/CompanionEtx.test.ts -t "source-bound qualified Outputs"
npm run test:smoke -- tests/smoke/outputs.spec.ts --workers=1
npm run outputs:fixtures
npm run outputs:compare -- "/absolute/path/to/private-exports"
```

### Radio preferences and separate app profiles (A01)

A01 distinguishes **captured radio settings** from **app-only profile
suggestions**. Neither path identifies a physical radio, converts models,
changes calibration or enables native settings export/radio writes.

Open a complete captured directory or native Companion document containing
one exact `RADIO/radio.yml`, choose **Radio preferences**, then explicitly select
**Pocket ELRS / EdgeTX v2.12.4**. Loose/missing/aliased/ambiguous paths,
incomplete captures, files over 1 MiB, failed native CRC/profile checks or
incomplete protected calibration/control/registration context block drafting.
Opening/selecting an app profile does not select this context or requalify files.

Only the existing **speakerVolume** scalar is editable: native **-12..11**
steps, displayed by the radio/Companion with a **+12** offset.
**Apply volume to RAM draft** validates pending integer text and reconstructs
that scalar and required CRC from immutable original bytes. Blank is not zero;
invalid values remain visible without changing the last valid draft/history.
Calibration, hardware/registration, saved active declarations,
`currModelFilename`, unknown/unowned fields and all model/sidecar bytes stay
exact. The protected fingerprint is not physical identity.

Undo/redo retains at most 100 commands with an explicit discarded-step count;
reset always restores exact original bytes and spelling. Pending text blocks
history movement until applied/discarded. Context/view/source/workspace changes
join the focused **Discard unsaved radio preferences?** guard, shared busy/
cancel/stale/unmount behavior and best-effort browser unload warning.
Reload loses the RAM draft. Original downloads/backups/Companion archives
remain captured originals; there is **no preference draft export or apply**.
R03's separately gated restore review is unchanged.

**App radio profiles (not radio identity)** is a separate Local Files panel,
usable without a workspace. Each RAM profile contains only:

- An app-generated UUID and distinct user alias of 1..40 characters; avoid
  personal/secret aliases. Leading/trailing whitespace, control characters,
  invalid Unicode and case/NFC alias collisions are rejected, not normalized.
- The supported `pocket-elrs-2.12.4` format context and an optional native
  speaker-volume default (`null`/blank means no default).

No source files, paths, handles, calibration, registration/receiver IDs,
protected fingerprints or radio/model configuration are stored. Selecting,
adding, updating or deleting a RAM profile never applies defaults or converts/
rewrites/requalifies loaded data. In an already qualified preference draft,
**Copy app-profile volume to pending input** is a separate explicit action.
It only copies a matching nonempty default into pending text; Apply is still
required for a validated RAM command. Changing the selected profile alone
leaves current/pending/applied radio preferences and model contexts untouched.

Browser retention is **off by default** and needs explicit session consent:

1. Check the app-profile storage consent, then **Load retained app profiles**.
   Checking consent alone reads nothing. If RAM profiles already exist,
   explicitly acknowledge replacing that list. A missing storage key is an
   explicit empty load, not a corrupt-data fallback.
2. Add/update/delete profiles in RAM, then **Save app profiles to this browser**.
   No edit autosaves. Save requires a successful prior load, checks that retained
   data still matches the loaded/last-saved value, and reads back the new value.
   A conflict or failed save requires explicit reload before retrying.
3. Use **Delete retained app profiles** only after its separate confirmation.
   Deletion and absence readback affect only this profile key, releasing the RAM
   list; no radio files or R01 recovery bindings are deleted.

The local-storage key is `edgetx-app-radio-profiles-v1`, with a strict
`edgetx-app-radio-profiles` version-1 JSON envelope, at most **20 profiles /
16 KiB**, bounded JSON depth/nodes and duplicate/unknown-key rejection.
Unsupported versions, corrupt data, denied access, quota/conflict/readback
errors are reported explicitly without silent reset, migration, overwrite
or empty-list success. Explicit deletion remains available for invalid retained
data after confirmation; recovery is not inferred.

Consent is not persisted. Reload requires consenting and loading again.
Withdrawing consent releases RAM app profiles/selection without accessing or
deleting retained data. Profiles are scoped to this browser profile and exact
origin, including port: development `127.0.0.1:5173` and preview
`127.0.0.1:4173` do not share them. Storage is not encrypted, a device backup,
physical identity or a guaranteed all-tab transaction. Another tab can race a
check/write; a browser/profile/origin change or cleared site data can lose data.
Clearing **all** site data can also remove R01 bindings and block automatic
recovery; the dedicated app-profile delete action does not do that.

```sh
npm test -- tests/unit/RadioPreferences.test.ts tests/unit/AppRadioProfiles.test.ts tests/unit/RadioProfilesUi.test.ts
npm test -- tests/unit/RadioPreferences.test.ts -t "changes only existing volume/CRC"
npm run test:smoke -- tests/smoke/radio-profiles.spec.ts --workers=1
```

Tests cover exact protected/unowned bytes/CRC, bounds/history, strict schema,
consent-before-access, explicit retention/deletion, denied/quota/corrupt/conflict/
readback errors, UI/root dirty guards and profile/no-conversion/default separation.
Chromium/Firefox/WebKit verify actual origin-local save/reload/withdraw/delete,
only minimal retained fields, unchanged archives and independent model contexts.
Only this supported preference/profile subset is implemented; broader settings,
broader Inputs operations and R04 hardware release remain gated.

### Official catalog and opaque artifact review (initial U01)

**Official downloads (review only)** is independent of workspaces/app profiles.
Nothing is fetched on opening/reloading the app, changing a catalog or selecting
a release. Use **Load first stable release page**, then explicitly select a
release and archive. Previous/next pages each need a separate action; only one
page is retained. Drafts, prereleases and non-`vMAJOR.MINOR.PATCH` tags are not
offered. An empty page is not proof that no other stable releases exist.

The two fixed public sources are GitHub releases for `EdgeTX/edgetx` and
`EdgeTX/edgetx-sdcard`. Requests are anonymous GET/CORS with credentials omitted,
no referrer, no upload, no automatic retry and no proxy/backend. GitHub and its
release-asset hosts see normal network details plus the catalog/page/tag/asset
requested; configuration, app aliases/profiles and radio identifiers are never
sent. Exact official release/download URLs, bounded portable filenames, IDs,
sizes, stability flags and optional published SHA-256 are validated. JSON is
strict UTF-8 with duplicate-key/depth/node limits; unowned GitHub metadata is
ignored, not rendered as HTML.

- Firmware offers only each release's **whole multi-target firmware ZIP**.
  Opaque review does not inspect/extract embedded `fw.json`/binaries; the separate
  pinned Pocket member step below is an explicit exception. No internal RF
  option, board revision or physical hardware compatibility is qualified.
- For SD packs, select a release and use **Load selected release SD targets**.
  The selected stable tag's official `sdcard.json` supplies
  a `targets` array of `[name, target prefix, asset stem]` tuples. Only the exact RadioMaster Pocket /
  `pocket-` mapping is supported here, and its ZIP must exist in the same release.
  Select that claimed target and its archive separately. Missing/unknown target
  data or a 404 fails explicitly; no static fallback or USB/filename guessing.
  SD/firmware releases are independent: SD v2.12.3 does not become v2.12.4.
- Release metadata never expands the supported Pocket ELRS/v2.12.4 configuration
  codec, identifies your radio or changes a loaded editor/profile context.

Use **Fetch selected whole archive for review** for a bounded direct attempt.
In an isolated real Chromium probe, official release and SD metadata GETs
returned readable CORS 200 responses; an official firmware archive **HEAD**
failed browser fetch. That probe did not download archive payloads or establish
GET availability for all assets/browsers. Runtime GET/network/CORS/rate-limit/
unavailable errors are reported without a proxy or bypass.

The **Official asset link** is a separate external browser link: it can download
directly without app preparation, and the app does not verify its result.
Save offline away from the source/radio/SD card, then explicitly choose that file
in **Review local artifact** while the intended catalog asset is still selected.
Local selection is a new read-only action, not an automatic fallback or upload.
Without a selected catalog asset, local provenance/release/target remain unknown.
Renaming a file neither proves nor changes compatibility.

Both paths detach opaque bytes in RAM, compute SHA-256 and compare selected
catalog size and published GitHub SHA-256 when present. Size/hash mismatches
block review. A missing published digest means **size-only, unverified
integrity**; an unattributed file has unknown provenance. A matching GitHub
digest is integrity against that metadata, **not a vendor signature,
independent authenticity check, ZIP/content validation or hardware/RF proof**.
Opaque review executes/extracts nothing; a reviewed file can still be unsuitable.

Review these limits, acknowledge an offline save away from source/radio, then
**Prepare unchanged artifact** and separately **Download reviewed artifact**.
The browser controls destination/completion; no action confirms actual retention,
installation or flashing. Changing catalog/release/target/asset or withdrawing
an acknowledgement invalidates prepared output. Cancelled file selection keeps
the previous review; an accepted failed replacement releases it. **Release
artifact from RAM** drops the snapshot; reload drops all catalog/review state.
This section does not write any source/radio files or change the R04 gates.

Bounds are **20 releases/page, 50 manually requested pages, 2 MiB metadata per
response, 128 assets/release, 256 SD target tuples and 64 MiB per artifact/local
file**. Empty files are rejected. Network timeouts are **30 s metadata / 120 s
artifact**. Actual received bytes are bounded even without Content-Length.
Cancellation prevents publishing partial/stale results; a local snapshot or
uncancellable SHA-256 operation may need to finish before busy is released.
These are payload bounds, not a browser-heap guarantee: snapshots, network/read/
hash buffers and any independently open workspace can coexist.

```sh
npm test -- tests/unit/DownloadCatalog.test.ts tests/unit/DownloadsUi.test.ts
npm test -- tests/unit/DownloadCatalog.test.ts -t "distinguishes local catalog comparison"
npm run test:smoke -- tests/smoke/downloads.spec.ts --workers=1
```

Ordinary tests use synthetic opaque bytes and mocked official requests, not live
downloads or deployable firmware. This is the initial catalog/integrity slice,
not full U01 per-target firmware compatibility. The pinned exception below does
not qualify additional targets/releases, SD/sound installation or WebUSB/DFU flashing.

### Pinned Pocket firmware-member review (next U01 slice)

After an explicitly catalog-selected **official v2.12.4 whole firmware bundle**
passes size/published GitHub SHA-256 review, the optional **Pinned Pocket firmware
member (offline only)** section can inspect that exact retained reference.
The locally computed whole-bundle hash must also match the recorded pin below.
An unattributed file, missing digest, different release or changed reference
stays opaque, even if its filename looks right. Local readback must retain the
intended catalog selection; no new network/proxy path is added.

1. **Inspect pinned firmware bundle manifest** checks all bounded central/local
   ZIP headers and expands only the exact root `fw.json`. Its CRC and pinned
   SHA-256 must match; strict JSON requires an unambiguous exact
   `["RadioMaster Pocket", "pocket-"]` target pair. Nested/renamed manifests and
   unsupported/duplicate claims have no guessed fallback. The pinned flat ZIP
   must contain exactly one Pocket binary candidate with the expected name/size.
2. Explicitly select the Pocket **manifest claim**, then **Extract selected
   Pocket member for review**. Only `pocket-def35ad.bin` is expanded in RAM,
   with actual byte bounds, CRC and pinned SHA-256 checks before publication.
   Other binary payloads are not expanded or CRC-checked. No directory is
   created, permissions restored, executable run or source/radio file written.
3. Review the package/source and unknown compatibility limits, separately
   acknowledge saving offline away from source/radio/SD card, then **Prepare
   pinned firmware binary** and **Download reviewed Pocket binary**. These
   acknowledgements are independent of whole-archive preparation. The browser
   controls destination/completion; no action confirms actual retention,
   installation or flashing.

The reference was read from the official v2.12.4 asset, not a local radio:
45 members / 59,836,910 aggregate declared expanded bytes. The upstream tag
resolves to `def35ad324896b45d6607d4778536b1bc5360d20`. Its build maps
Pocket to `PCB=X7` / `PCBREV=POCKET`, with default CROSSFIRE; this is a source/
package claim, **not identification of your radio, ELRS/CC2500 option,
compatible upgrade approval, reproducible-build proof or vendor signature**.
The configuration codec remains pinned independently; R04 is unchanged.

| Reference bytes                      | SHA-256                                                            |
| ------------------------------------ | ------------------------------------------------------------------ |
| Whole ZIP (31,530,699 bytes)         | `cea098f12ac2710b3611a5bd9eff2ef73a35396c1aba0b433aff1fa3d339875b` |
| Root `fw.json` (1,762 bytes)         | `3b5425842084a0c3b7f476eb9672e0cfa8f86fb6ef35ea6628cd58a7235cef65` |
| `pocket-def35ad.bin` (519,580 bytes) | `8e863307a61815588e2c6ffa68d2e0156b5481c9d2e03826afa65f9c47c357a4` |

Firmware inspection caps the archive at **64 MiB**, manifest at **2 MiB**,
central metadata at **4 MiB**, members at **512**, aggregate **declared**
expanded size at **256 MiB**, and the selected binary at **8 MiB**.
Only stored/raw-DEFLATE ZIP32 and validated standard timestamp (`0x5455`) /
Unix UID-GID (`0x7875`) extra layouts are accepted. Unknown/duplicate/malformed
extras, encryption, ZIP64, links, unsafe/case/Unicode aliases, parent conflicts,
overlap, hidden local data, comments and inconsistent headers block inspection.
Declared and actual selected expansion are bounded; these are payload bounds,
not a total heap guarantee. The shared ZIP core retains Companion's stricter
**no-extra-fields** policy and original limits.

Target/artifact changes release member/prepared bytes and acknowledgements.
Cancellation/unmounting cannot publish stale results; a native hash may need to
finish before shared busy is released. Parent catalog/file/opaque-download
controls cannot overlap member work. Cancelled file selection retains existing
reviews; accepted failed replacement releases them. **Release firmware member
review** drops only the member state, leaving the original opaque review intact.
Reload loses all RAM-only review state.

```sh
npm test -- tests/unit/FirmwareBundle.test.ts tests/unit/FirmwareMemberUi.test.ts
npm test -- tests/unit/FirmwareBundle.test.ts -t "checks synthetic structure"
npm run test:smoke -- tests/smoke/firmware-member.spec.ts --workers=1
npm run firmware:verify -- "/absolute/path/to/edgetx-firmware-v2.12.4.zip"
```

`firmware:verify` reads one explicitly supplied regular file with a finite byte
cap, uses the production review/index/manifest/member engine with real SHA-256,
prints a fingerprint result, and writes no firmware output. It does not download
the ZIP or contact GitHub; its fixed catalog record is verification-only.
The actual official reference passed this engine and Chromium/Firefox/WebKit
inspection/extraction/preparation without hash mocks or firmware output writes.

Ordinary CI commits no full ZIP/binary and needs no live release endpoint.
Its synthetic, non-deployable fixtures use an explicitly test-only digest oracle
for positive pinned UI paths; negative hashes remain negative. Those tests cover
control flow/policy, not real package authenticity. The oracle is not in the app.
Actual reference qualification above is separate. Broader firmware/target/RF
compatibility, SD installation and WebUSB/DFU flashing remain unqualified.

### Native YAML scalar codec (F04)

`src/domain/edgetx/` contains a **verification-only** codec used by the RAM draft
UI and wrapped by E03/E04/C02's restricted existing name/timer/Inputs export boundary, not a general model-export or
radio-write codec. The raw workspace still reports content validation as
not run. The codec requires an explicitly selected Pocket ELRS/v2.12.4 target;
it never infers a model's board from the filename or current project target.

- YAML `2.9.1` uses a failsafe, string-preserving AST to locate existing scalar
  ranges. The codec never converts the document to a JS object or serializes the
  whole document. Targeted edits preserve other bytes, comments, unknown fields,
  leading-zero masks and original line endings.
- Inspection is capped at **1 MiB, 50,000 AST nodes including mapping keys, and
  64 container levels including the root mapping**. Invalid UTF-8, duplicate
  keys, tags, anchors, aliases, merges, unsupported structures/targets and failed
  integrity checks stay read-only with original bytes available.
- The owned subset covers model/timer names, timer mode/start/switch/persistence/announcements,
  selected input/mix fields, and radio speaker volume. Everything else is opaque.
  Input percentages use +/-100; mixes use +/-500. Timer starts use seconds.
  Flight-mode bit strings retain their order/leading zeroes; set bits disable
  modes. Radio volume uses signed native steps (-12 through 11), with a +12
  Companion slider offset. References expose their native index bases and
  unsupported tokens are never silently changed to `NONE`.
- Radio candidates recompute CRC-16/CCITT over exact emitted body bytes.
  Calibration, registration fields and `manuallyEdited` are not editable by this
  codec; a missing marker in normal Companion output is retained as absent.
  No checksum mismatch is accepted through a zero value or override flag.

Focused checks:

```sh
npm test -- tests/unit/NativeYaml.test.ts tests/unit/NativeReferences.test.ts
```

The sanitized baseline and both edited candidate archives have been opened in
Companion 2.12.4. Reexported model fields passed `codec:compare`. The displayed
`I2:Ele` and `SB-` correspond to native `I1` and `SB1`; an unchecked weight
"Use source" checkbox is correct for the literal value 75%.
This is qualification of the tested scalar subset used by verification drafts.
E03 separately checks its name-only output path; neither qualifies general
native export, whole-model equivalence or radio writes.

To reproduce the verification when changing the codec:

1. Run `npm run codec:fixtures` **after** browser tests. It creates
   `test-results/f04-companion/native-candidate.etx` and
   `test-results/f04-companion/companion-candidate.etx`, plus edited YAML files
   and `expected.json`. Playwright clears `test-results/` on its next run.
2. Open both archives using a Pocket profile in **Companion 2.12.4**. They must
   open without parse/version/checksum warnings. Check model **CodecTest**, timer
   **Tst** set to **ON / 00:01:00**, and the first mix's **75%** weight, second
   virtual input (native **I1**) and SB middle-position condition (native **SB1**).
   The radio's native volume is **4** (Companion slider position **16**).
3. Export each CodecTest model to a private directory outside the repository as
   **`native-companion-export.yml`** and **`companion-companion-export.yml`**.
   Run `npm run codec:compare -- "/path/to/private-exports"` to compare qualified
   fields. This is not a whole-model equivalence or hardware qualification claim.

The timer is an explicitly synthetic seed added for this check: its existing
start scalar changes from 30 to 60 seconds. It is not a radio-generated timer
fixture. The helper uses Vite's TS loader and the pinned `fflate` ZIP library,
closes its loader, and writes only generated artifacts under the ignored
`test-results/` directory. **Never write these synthetic-calibration artifacts
to a radio or replace the reviewed corpus with them.**

### Code conventions and CI

Use TypeScript and Vue `<script setup lang="ts">`, PascalCase component filenames,
semantic HTML, and theme tokens/Tailwind utilities. Import components and
composables explicitly; type checking must not depend on generated auto-import
declarations or a previous Vite build.

Prettier owns formatting: four-space indentation by default, two spaces for
JSON/YAML/Markdown, 120-column print width, double quotes, semicolons, and LF.
ESLint checks source, tests, and configuration without duplicating formatting
rules. Unit/component tests live in `tests/unit/`; Playwright smoke tests live in
`tests/smoke/`. Add focused behavior tests, not snapshots of implementation details.

GitHub Actions runs formatting, lint, type checking, unit tests, and built-app
smoke tests on pull requests and pushes to `main`. Its 20-minute job limit also
covers browser/system-library installation. Git hooks are not required.
`.github/mcp.json` configures interactive Playwright MCP browser tooling for
Copilot CLI; it is separate from the automated `@playwright/test` suite.

### Dependency audit

`npm audit --omit=dev` reports no production dependency advisories. The full
audit currently reports moderate development-only advisories through Vue Test
Utils' `js-beautify` dependencies (`glob`, `editorconfig`, and `minimatch`).
Compatible fixes have been applied; the remaining chain has no compatible
resolution from `npm audit fix`. Do not force upgrades or cross-major overrides
without verifying their compatibility.

## License

This project uses the [GNU General Public License v2.0](LICENSE), the same
license as EdgeTX.
