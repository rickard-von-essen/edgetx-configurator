# M6: expansion and product readiness

## X01. Expand the qualified board/display matrix

**Priority:** P3. **Depends on:** F01, F04, R04, C01.

**Work:** Add a second monochrome radio with different controls, then 212x64 and
color profiles. Cover storage/control/display variations and RF variants with
their own fixtures and hardware qualification.

**Acceptance/tests:** Capabilities and writer support are explicit per profile.
Raw backup remains available independently of editor support; unsupported radios
never inherit Pocket's limits or settings mappings. [S1, S9]

## X02. Add explicit migration, legacy import and disaster recovery

**Priority:** P3. **Depends on:** X01, E05, R03.

**Work:** Define supported source-to-target firmware/schema conversions and
legacy Companion/OpenTX imports as separate adapters. Preserve originals and
show conversion loss/mapping previews. Specify exact same-unit recovery as a
separate non-default operation.

**Acceptance/tests:** No silent cross-version/board conversion or calibration
cloning. Legacy binaries are not guessed from arbitrary bytes. Unsupported
fields and lossy changes require review; exact recovery verifies the physical
unit/version and explicitly explains calibration replacement. [S6, S8]

## X03. Harden supported workflows for product release

**Priority:** P2, ongoing. **Depends on:** F03, R04, U02.

**Work:** Complete localization/onboarding, accessibility, large-data performance,
privacy/retention controls, support diagnostics and the OS/browser test matrix.
Assess PWA/offline deployment or native fallback only against demonstrated
requirements; do not assume a desktop wrapper is necessary.

**Acceptance/tests:** The published support matrix describes real limitations
and excludes unfinished features. Documentation, recovery instructions,
fixture provenance and CI remain current; no silent telemetry or data retention.

[Backlog index](../IMPLEMENTATION_TASKS.md) | [Shared guidance](OVERVIEW.md) | [Research references](REFERENCES.md)
