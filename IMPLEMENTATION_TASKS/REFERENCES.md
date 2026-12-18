# Research references

Manual pages are UX references for the v2.12 manual. Storage truth and fixture
expectations must come from the pinned supported firmware/Companion release.
The development checkout was examined at
`54df93de52a87f18bd77273ac0f31438a03d82d4`; Buddy at
`66401b2fcec2c31976930c982c220820b1cee7f8`.

- **S1:** [Monochrome radio manual and supported models](https://manual.edgetx.org/bw-radios).
- **S2:** [Model Select](https://manual.edgetx.org/bw-radios/model-select) and [SD-card layout](https://manual.edgetx.org/bw-radios/radio-settings/sd-card).
- **S3:** [Update/backup procedure and SD preservation](https://manual.edgetx.org/installing-and-updating-edgetx/update-from-opentx-to-edgetx-1).
- **S4:** [Model Setup](https://manual.edgetx.org/bw-radios/model-select/setup), [control flow](https://manual.edgetx.org/bw-radios/model-select/inputs-mixes-and-outputs), [Inputs](https://manual.edgetx.org/bw-radios/model-select/inputs-mixes-and-outputs/inputs), [Mixes](https://manual.edgetx.org/bw-radios/model-select/inputs-mixes-and-outputs/mixes), [Outputs](https://manual.edgetx.org/bw-radios/model-select/inputs-mixes-and-outputs/outputs).
- **S5:** [Stable `.etx` ZIP reader/writer](https://github.com/EdgeTX/edgetx/blob/def35ad324896b45d6607d4778536b1bc5360d20/companion/src/storage/etx.cpp).
- **S6:** [Stable models/settings tree and calibration preservation](https://github.com/EdgeTX/edgetx/blob/def35ad324896b45d6607d4778536b1bc5360d20/companion/src/storage/labeled.cpp) and [SD storage adapter](https://github.com/EdgeTX/edgetx/blob/def35ad324896b45d6607d4778536b1bc5360d20/companion/src/storage/sdcard.cpp).
- **S7:** [Stable firmware YAML/checksum recovery](https://github.com/EdgeTX/edgetx/blob/def35ad324896b45d6607d4778536b1bc5360d20/radio/src/storage/sdcard_yaml.cpp) and [hardware settings](https://manual.edgetx.org/bw-radios/radio-settings/hardware).
- **S8:** [Development storage dispatch](https://github.com/EdgeTX/edgetx/blob/54df93de52a87f18bd77273ac0f31438a03d82d4/companion/src/storage/storage.cpp), [tree writes](https://github.com/EdgeTX/edgetx/blob/54df93de52a87f18bd77273ac0f31438a03d82d4/companion/src/storage/tree.cpp), [single-YAML import](https://github.com/EdgeTX/edgetx/blob/54df93de52a87f18bd77273ac0f31438a03d82d4/companion/src/storage/yaml.cpp).
- **S9:** [Companion editor panels/capability gates](https://github.com/EdgeTX/edgetx/blob/54df93de52a87f18bd77273ac0f31438a03d82d4/companion/src/modeledit/modeledit.cpp), [setup](https://github.com/EdgeTX/edgetx/blob/54df93de52a87f18bd77273ac0f31438a03d82d4/companion/src/modeledit/setup.cpp), [model/tool actions](https://github.com/EdgeTX/edgetx/blob/54df93de52a87f18bd77273ac0f31438a03d82d4/companion/src/mainwindow.cpp).
- **S10:** [Companion model round-trip tests and caveats](https://github.com/EdgeTX/edgetx/blob/54df93de52a87f18bd77273ac0f31438a03d82d4/companion/src/tests/model_yaml_roundtrip_test.cpp).
- **S11:** [Native Companion WASM simulator interface](https://github.com/EdgeTX/edgetx/blob/54df93de52a87f18bd77273ac0f31438a03d82d4/companion/src/simulation/wasmsimulatorinterface.h).
- **S12:** [Buddy SD jobs/protected directories](https://github.com/EdgeTX/buddy/blob/66401b2fcec2c31976930c982c220820b1cee7f8/src/shared/backend/services/sdcardJobs.ts) and [SD asset manifests](https://github.com/EdgeTX/buddy/blob/66401b2fcec2c31976930c982c220820b1cee7f8/src/shared/backend/services/sdcardAssets.ts).
- **S13:** [Buddy flashing/build job stages](https://github.com/EdgeTX/buddy/blob/66401b2fcec2c31976930c982c220820b1cee7f8/src/shared/backend/services/flashJobs.ts).
- **S14:** [Buddy firmware catalog/downloads](https://github.com/EdgeTX/buddy/blob/66401b2fcec2c31976930c982c220820b1cee7f8/src/shared/backend/services/firmwareStore.ts) and [browser capability checks](https://github.com/EdgeTX/buddy/blob/66401b2fcec2c31976930c982c220820b1cee7f8/src/renderer/compatibility/checks.ts).
- **S15:** [Directory API permissions, support and secure-context requirements](https://developer.mozilla.org/en-US/docs/Web/API/Window/showDirectoryPicker).
- **Release baseline:** [EdgeTX v2.12.4](https://github.com/EdgeTX/edgetx/releases/tag/v2.12.4), pinned to the supplied Pocket ELRS firmware and Companion captures; add release support through explicit fixture and compatibility work.

[Backlog index](../IMPLEMENTATION_TASKS.md) | [Shared guidance](OVERVIEW.md) | [Research references](REFERENCES.md)
