# EdgeTX Configurator implementation backlog

The detailed backlog is split by milestone under `IMPLEMENTATION_TASKS/`.
Existing headings are retained here so prior links continue to resolve.

[Status and shared guidance](IMPLEMENTATION_TASKS/OVERVIEW.md)

## Recommended starting point

[Details](IMPLEMENTATION_TASKS/OVERVIEW.md#recommended-starting-point)

## Current application boundary

[Details](IMPLEMENTATION_TASKS/OVERVIEW.md#current-application-boundary)

## Facts that shape the implementation

[Details](IMPLEMENTATION_TASKS/OVERVIEW.md#facts-that-shape-the-implementation)

## Backup and restore terminology

[Details](IMPLEMENTATION_TASKS/OVERVIEW.md#backup-and-restore-terminology)

## Safety and quality rules for every milestone

[Details](IMPLEMENTATION_TASKS/OVERVIEW.md#safety-and-quality-rules-for-every-milestone)

## Milestones and priorities

[Details](IMPLEMENTATION_TASKS/OVERVIEW.md#milestones-and-priorities)

## M0: foundations

[Details](IMPLEMENTATION_TASKS/M0_FOUNDATIONS.md#m0-foundations)

### F01. Pin compatibility profiles and a fixture corpus

[Details](IMPLEMENTATION_TASKS/M0_FOUNDATIONS.md#f01-pin-compatibility-profiles-and-a-fixture-corpus)

### F02. Add local file/directory adapters and capability UX

[Details](IMPLEMENTATION_TASKS/M0_FOUNDATIONS.md#f02-add-local-filedirectory-adapters-and-capability-ux)

### F03. Introduce a raw workspace and operation navigation

[Details](IMPLEMENTATION_TASKS/M0_FOUNDATIONS.md#f03-introduce-a-raw-workspace-and-operation-navigation)

### F04. Prove document-preserving YAML and capability codecs

[Details](IMPLEMENTATION_TASKS/M0_FOUNDATIONS.md#f04-prove-document-preserving-yaml-and-capability-codecs)

## M1: first useful backup and offline restore

[Details](IMPLEMENTATION_TASKS/M1_BACKUP_AND_RESTORE.md#m1-first-useful-backup-and-offline-restore)

### B01. Add backup scope selection and complete inventory

[Details](IMPLEMENTATION_TASKS/M1_BACKUP_AND_RESTORE.md#b01-add-backup-scope-selection-and-complete-inventory)

### B02. Export a lossless, versioned backup archive

[Details](IMPLEMENTATION_TASKS/M1_BACKUP_AND_RESTORE.md#b02-export-a-lossless-versioned-backup-archive)

### B03. Inspect backups and preview a restore without writes

[Details](IMPLEMENTATION_TASKS/M1_BACKUP_AND_RESTORE.md#b03-inspect-backups-and-preview-a-restore-without-writes)

### B04. Restore into a new offline working folder

[Details](IMPLEMENTATION_TASKS/M1_BACKUP_AND_RESTORE.md#b04-restore-into-a-new-offline-working-folder)

## M2: model browsing and small offline edits

[Details](IMPLEMENTATION_TASKS/M2_MODELS.md#m2-model-browsing-and-small-offline-edits)

### E01. Add a read-only model browser

[Details](IMPLEMENTATION_TASKS/M2_MODELS.md#e01-add-a-read-only-model-browser)

### E02. Add reversible draft editing, validation and change review

[Details](IMPLEMENTATION_TASKS/M2_MODELS.md#e02-add-reversible-draft-editing-validation-and-change-review)

### E03. Deliver the first model-name edit/export slice

[Details](IMPLEMENTATION_TASKS/M2_MODELS.md#e03-deliver-the-first-model-name-editexport-slice)

### E04. Add timers and model notes/checklists

[Details](IMPLEMENTATION_TASKS/M2_MODELS.md#e04-add-timers-and-model-noteschecklists)

### E05. Add native Companion `.etx` interchange

[Details](IMPLEMENTATION_TASKS/M2_MODELS.md#e05-add-native-companion-etx-interchange)

### E06. Add model lifecycle and label/slot management

[Details](IMPLEMENTATION_TASKS/M2_MODELS.md#e06-add-model-lifecycle-and-labelslot-management)

## M3: qualified same-radio restore and apply

[Details](IMPLEMENTATION_TASKS/M3_RADIO_APPLY.md#m3-qualified-same-radio-restore-and-apply)

### R01. Build the reviewed operation and recovery engine

[Details](IMPLEMENTATION_TASKS/M3_RADIO_APPLY.md#r01-build-the-reviewed-operation-and-recovery-engine)

### R02. Apply/restore selected models to the same radio

[Details](IMPLEMENTATION_TASKS/M3_RADIO_APPLY.md#r02-applyrestore-selected-models-to-the-same-radio)

### R03. Add protected radio-settings restore

[Details](IMPLEMENTATION_TASKS/M3_RADIO_APPLY.md#r03-add-protected-radio-settings-restore)

### R04. Qualify and release radio-write capabilities

[Details](IMPLEMENTATION_TASKS/M3_RADIO_APPLY.md#r04-qualify-and-release-radio-write-capabilities)

## M4: broader Companion editing and tools

[Details](IMPLEMENTATION_TASKS/M4_EDITORS_AND_TOOLS.md#m4-broader-companion-editing-and-tools)

### C01. Add shared source/switch/reference controls

[Details](IMPLEMENTATION_TASKS/M4_EDITORS_AND_TOOLS.md#c01-add-shared-sourceswitchreference-controls)

### C02. Add Inputs editing

[Details](IMPLEMENTATION_TASKS/M4_EDITORS_AND_TOOLS.md#c02-add-inputs-editing)

### C03. Add Mixes editing

[Details](IMPLEMENTATION_TASKS/M4_EDITORS_AND_TOOLS.md#c03-add-mixes-editing)

### C04. Add Outputs editing

[Details](IMPLEMENTATION_TASKS/M4_EDITORS_AND_TOOLS.md#c04-add-outputs-editing)

### C05. Add Curves and Global Variables

[Details](IMPLEMENTATION_TASKS/M4_EDITORS_AND_TOOLS.md#c05-add-curves-and-global-variables)

### C06. Add Flight/Drive Modes and Heli settings

[Details](IMPLEMENTATION_TASKS/M4_EDITORS_AND_TOOLS.md#c06-add-flightdrive-modes-and-heli-settings)

### C07. Add Logical Switches and Special Functions

[Details](IMPLEMENTATION_TASKS/M4_EDITORS_AND_TOOLS.md#c07-add-logical-switches-and-special-functions)

### C08. Add RF/module, failsafe and trainer configuration

[Details](IMPLEMENTATION_TASKS/M4_EDITORS_AND_TOOLS.md#c08-add-rfmodule-failsafe-and-trainer-configuration)

### A01. Add radio preferences and app radio profiles

[Details](IMPLEMENTATION_TASKS/M4_EDITORS_AND_TOOLS.md#a01-add-radio-preferences-and-app-radio-profiles)

### A02. Add telemetry configuration and local log viewing

[Details](IMPLEMENTATION_TASKS/M4_EDITORS_AND_TOOLS.md#a02-add-telemetry-configuration-and-local-log-viewing)

### A03. Add display and associated asset management

[Details](IMPLEMENTATION_TASKS/M4_EDITORS_AND_TOOLS.md#a03-add-display-and-associated-asset-management)

### A04. Investigate firmware-backed simulation

[Details](IMPLEMENTATION_TASKS/M4_EDITORS_AND_TOOLS.md#a04-investigate-firmware-backed-simulation)

### A05. Add compare, print/export and guided model creation

[Details](IMPLEMENTATION_TASKS/M4_EDITORS_AND_TOOLS.md#a05-add-compare-printexport-and-guided-model-creation)

## M5: Buddy-equivalent update workflows

[Details](IMPLEMENTATION_TASKS/M5_UPDATES.md#m5-buddy-equivalent-update-workflows)

### U01. Add version/target catalog and reviewed downloads

[Details](IMPLEMENTATION_TASKS/M5_UPDATES.md#u01-add-versiontarget-catalog-and-reviewed-downloads)

### U02. Add reviewed SD-card and sound-pack updates

[Details](IMPLEMENTATION_TASKS/M5_UPDATES.md#u02-add-reviewed-sd-card-and-sound-pack-updates)

### U03. Add separately qualified WebUSB/DFU flashing

[Details](IMPLEMENTATION_TASKS/M5_UPDATES.md#u03-add-separately-qualified-webusbdfu-flashing)

### U04. Add optional custom/cloud build support

[Details](IMPLEMENTATION_TASKS/M5_UPDATES.md#u04-add-optional-customcloud-build-support)

## M6: expansion and product readiness

[Details](IMPLEMENTATION_TASKS/M6_EXPANSION.md#m6-expansion-and-product-readiness)

### X01. Expand the qualified board/display matrix

[Details](IMPLEMENTATION_TASKS/M6_EXPANSION.md#x01-expand-the-qualified-boarddisplay-matrix)

### X02. Add explicit migration, legacy import and disaster recovery

[Details](IMPLEMENTATION_TASKS/M6_EXPANSION.md#x02-add-explicit-migration-legacy-import-and-disaster-recovery)

### X03. Harden supported workflows for product release

[Details](IMPLEMENTATION_TASKS/M6_EXPANSION.md#x03-harden-supported-workflows-for-product-release)

## Definition of done for an implementation item

[Details](IMPLEMENTATION_TASKS/DEFINITION_OF_DONE.md#definition-of-done-for-an-implementation-item)

## Research references

[Details](IMPLEMENTATION_TASKS/REFERENCES.md#research-references)
