# M5: Buddy-equivalent update workflows

## U01. Add version/target catalog and reviewed downloads

**Priority:** P2. **Depends on:** F01, F02.

**Work:** Read official release/target metadata, offer stable selections and
explicitly chosen local artifacts, and download compatible firmware/SD assets.
Validate CORS/API behavior before adding any minimal proxy/backend.

**Acceptance/tests:** Unknown targets, unavailable releases and download errors
are explicit. Never infer a board solely from a common STM32 USB ID or filename.
Separate computed integrity checks from vendor authenticity claims. No automatic
updates. This work can run alongside M2. [S12-S14]

**Initial slice implemented, not the full compatibility milestone.** The
standalone Downloads section makes no mount-time requests and shares no app
profiles, configuration or radio identifiers. Explicit anonymous direct requests
load fixed official firmware/SD release pages (20 rows/page, 50 manually requested
pages, 2 MiB/response), exclude draft/prerelease/nonstable tags, validate bounded
strict JSON and exact official links, and select no release/target/asset
automatically. Only whole multi-target firmware ZIPs are offered. The selected
stable SD tag's official manifest `targets` tuples `[name, target prefix, asset stem]` map Pocket
to an existing release ZIP; missing/unknown targets have no static fallback.
Release versions never extend the pinned configuration codec.

Artifacts remain opaque RAM snapshots, capped at 64 MiB with actual response-byte
bounds, network timeouts and cancellation. Explicit fetch or local selection
compares catalog size and published GitHub SHA-256 when present. Missing digests
remain unverified; unattributed local files retain unknown provenance. Computed
hashes or matching GitHub metadata are not vendor signatures, board/RF
identification or compatibility qualification. Separate acknowledgement,
preparation and unchanged-byte download actions never imply saving/installation.
Choice changes and accepted failed replacements release prior prepared bytes;
cancelled file selection retains prior review.

The isolated Chromium live probe read official release and SD metadata with CORS
200, but an archive HEAD failed browser fetch. The app attempts real GET only on
request, reports network/CORS/rate/unavailable/limit/integrity errors and offers
the official external link plus separate local readback. No proxy/backend,
credentials, hidden fallback, extraction, SD installation, USB/DFU or flashing.
Synthetic unit/component and Chromium/Firefox/WebKit mocked-network workflows
cover the initial slice; live endpoints are not ordinary CI dependencies.
The initial opaque slice does not qualify per-target firmware extraction;
the separately bounded pinned exception follows. U02/U03 and R04 write gates
are unchanged.

**Next pinned-member slice implemented, still not full U01 compatibility.**
Only a genuine catalog-reviewed, published SHA-matched v2.12.4 firmware archive
matching the recorded whole-ZIP pin can enter explicit member inspection.
The shared indexed ZIP32 core preflights every central/local header and portable
path, then expands only root `fw.json` and the explicitly selected Pocket binary.
The manifest's exact Pocket pair, CRC and recorded SHA plus the unambiguous
`pocket-def35ad.bin` name/size/CRC/SHA bind the package/reference claim.
Unknown/unattributed artifacts and other releases stay opaque. No selection,
extraction or prepared binary is automatic; acknowledgements and browser download
are separate and never establish actual retention, installation, physical-radio/
RF compatibility or a vendor signature.

The approved reference is 31,530,699 bytes / 45 members; the Pocket member is
519,580 bytes, with recorded SHA fingerprints and upstream commit
`def35ad324896b45d6607d4778536b1bc5360d20` in the implementation/README.
Firmware bounds are 64 MiB archive, 2 MiB manifest, 4 MiB central metadata,
512 members, 256 MiB aggregate declared expansion and 8 MiB selected binary.
Only validated standard timestamp/Unix extras are allowed for this policy;
Companion retains strict no-extras acceptance and B03 remains stored-only.
Cancellation/stale/unmount/parent-child busy guards prevent obsolete publication.
Other firmware payloads are not expanded or CRC-checked.

The actual official reference passed the production engine and real
Chromium/Firefox/WebKit inspection/extraction/preparation with genuine hashes,
without firmware output writes. `firmware:verify` reproduces the engine check
from an explicitly supplied reference file, not live metadata or a proxy.
Ordinary CI uses synthetic non-deployable data with an explicit test-only digest
oracle for positive pinned UI flow; it does not certify real package authenticity.
No full ZIP/binary is committed. Broader firmware/target/RF compatibility,
SD/sound installation, USB/DFU, flashing and R04 release remain unqualified.

## U02. Add reviewed SD-card and sound-pack updates

**Priority:** P2. **Depends on:** U01, R01, R04, B02.

**Work:** Plan official asset changes and selected languages against current
content, then execute through verified file jobs. Preserve RADIO/MODELS and
custom scripts/sounds/images by default; review conflicts and metadata updates.

**Acceptance/tests:** Updates do not erase custom content or treat a config-only
backup as a full-SD rollback. Cancellation/failure preserves a usable recovery
record. Factory-clean behavior requires a separate explicit policy. [S3, S12]

## U03. Add separately qualified WebUSB/DFU flashing

**Priority:** P2. **Depends on:** U01, R04, B02.

**Work:** Implement a dedicated permission/mode-selection, artifact review and
flashing pipeline for the first supported hardware target. Provide download/
bootloader instructions where browser/device/driver support is unavailable.

**Acceptance/tests:** Wrong/missing target information blocks flashing; partial
erase/write and disconnects have explicit recovery guidance. Backups and warnings
precede mutation. DFU is not used as a substitute for SD model-file access.
Bootloader/RF-module/receiver updates need separate qualification, not automatic
extension of the first radio-flashing path. [S3, S13-S14]

## U04. Add optional custom/cloud build support

**Priority:** P3. **Depends on:** U01.

**Work:** If the official build service remains suitable, add supported build
options, job progress and reviewed artifact downloads. Evaluate API contracts,
authentication, CORS, rate limits and service failure modes first.

**Acceptance/tests:** No embedded private tokens or automatic cloud upload of user
models. Download-only use remains separate from U03 flashing. Do not copy Buddy's
Electron/GraphQL architecture simply because it exists. [S13-S14]

[Backlog index](../IMPLEMENTATION_TASKS.md) | [Shared guidance](OVERVIEW.md) | [Research references](REFERENCES.md)
