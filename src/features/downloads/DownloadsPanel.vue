<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import UButton from "@nuxt/ui/components/Button.vue";
import { downloadOriginal } from "../../services/storage/browser";
import { loadCatalog, loadSdTargets } from "./catalog";
import type { CatalogKind, CatalogRelease, SdTarget } from "./catalog";
import { fetchArtifact, inspectLocalArtifact, prepareArtifactDownload } from "./artifact";
import type { ArtifactReview, ArtifactSelection } from "./artifact";
import { DOWNLOAD_LIMITS } from "./request";
import FirmwareMemberPanel from "./FirmwareMemberPanel.vue";

const kind = ref<CatalogKind>("firmware");
const page = ref(1);
const releases = shallowRef<readonly CatalogRelease[]>([]);
const releaseId = ref("");
const targets = shallowRef<readonly SdTarget[]>([]);
const targetPrefix = ref("");
const assetId = ref("");
const targetsLoaded = ref(false);
const unsupportedTargets = ref(0);
const loaded = ref(false);
const artifactBusy = ref(false);
const firmwareBusy = ref(false);
const busy = computed(() => artifactBusy.value || firmwareBusy.value);
const cancellable = ref(false);
const review = shallowRef<ArtifactReview>();
const prepared = shallowRef<ArtifactReview>();
const reviewed = ref(false);
const outsideSource = ref(false);
const errorMessage = ref("");
const status = ref("No catalog request made. Local artifacts and review bytes remain RAM-only.");
const release = computed(() => releases.value.find((row) => String(row.id) === releaseId.value));
const target = computed(() => targets.value.find((row) => row.prefix === targetPrefix.value));
const availableAssets = computed(() =>
    release.value?.kind === "firmware" ? release.value.assets : target.value ? [target.value.asset] : [],
);
const asset = computed(() => availableAssets.value.find((row) => String(row.id) === assetId.value));
const selection = computed<ArtifactSelection | undefined>(() =>
    release.value && asset.value ? { release: release.value, asset: asset.value } : undefined,
);
const oversized = computed(() => Boolean(asset.value && asset.value.size > DOWNLOAD_LIMITS.artifactBytes));
let controller: AbortController | undefined;
let generation = 0;
let disposed = false;

function clearArtifact() {
    review.value = undefined;
    prepared.value = undefined;
    reviewed.value = false;
    outsideSource.value = false;
}
function changed() {
    controller?.abort();
    clearArtifact();
    errorMessage.value = "";
    status.value =
        "Choices changed. Previous artifact review and prepared output released; nothing saved or installed.";
}
watch(
    kind,
    () => {
        releases.value = [];
        releaseId.value = "";
        page.value = 1;
        loaded.value = false;
        changed();
    },
    { flush: "sync" },
);
watch(
    releaseId,
    () => {
        targets.value = [];
        targetPrefix.value = "";
        assetId.value = "";
        targetsLoaded.value = false;
        unsupportedTargets.value = 0;
        changed();
    },
    { flush: "sync" },
);
watch(
    targetPrefix,
    () => {
        assetId.value = "";
        changed();
    },
    { flush: "sync" },
);
watch(assetId, changed, { flush: "sync" });
watch(
    [reviewed, outsideSource],
    () => {
        prepared.value = undefined;
    },
    { flush: "sync" },
);

async function operation(message: string, action: (signal: AbortSignal) => Promise<() => void>, canCancel = true) {
    if (busy.value) return;
    const current = ++generation;
    const capture = new AbortController();
    controller = capture;
    artifactBusy.value = true;
    cancellable.value = canCancel;
    errorMessage.value = "";
    status.value = message;
    try {
        const publish = await action(capture.signal);
        if (disposed || current !== generation || capture.signal.aborted) {
            if (!disposed && current === generation) status.value = "Operation cancelled. No new result retained.";
            return;
        }
        publish();
    } catch (error) {
        if (disposed || current !== generation) return;
        status.value = capture.signal.aborted
            ? "Operation cancelled. No partial result retained; nothing saved or installed."
            : "Operation failed. No new result retained; nothing saved or installed.";
        if (!capture.signal.aborted)
            errorMessage.value = error instanceof Error ? error.message : "The catalog/artifact operation failed.";
    } finally {
        if (current === generation) {
            controller = undefined;
            artifactBusy.value = false;
            cancellable.value = false;
        }
    }
}
async function catalog(requestedPage: number) {
    if (busy.value) return;
    clearArtifact();
    releases.value = [];
    releaseId.value = "";
    loaded.value = false;
    const requestedKind = kind.value;
    await operation("Loading an anonymous official release page; no radio/app data is sent.", async (signal) => {
        const result = await loadCatalog(requestedKind, requestedPage, signal);
        return () => {
            page.value = requestedPage;
            releases.value = result;
            loaded.value = true;
            status.value = result.length
                ? `Official page ${requestedPage} loaded. Select a stable release explicitly; no release or asset was selected.`
                : `No stable vMAJOR.MINOR.PATCH releases on page ${requestedPage}. Other pages are not searched automatically.`;
        };
    });
}
async function sdTargets() {
    const selected = release.value;
    if (!selected || busy.value) return;
    clearArtifact();
    targets.value = [];
    targetPrefix.value = "";
    assetId.value = "";
    targetsLoaded.value = false;
    await operation("Loading this selected stable tag's official SD manifest.", async (signal) => {
        const result = await loadSdTargets(selected, signal);
        return () => {
            targets.value = result.targets;
            unsupportedTargets.value = result.unsupported;
            targetsLoaded.value = true;
            status.value = result.targets.length
                ? "Official Pocket SD mapping loaded. Select its claimed target and ZIP explicitly; physical compatibility remains unverified."
                : "No supported Pocket SD target in this manifest. Unknown targets are not guessed or replaced by a static table.";
        };
    });
}
function publishReview(result: ArtifactReview) {
    review.value = result;
    status.value =
        "Opaque artifact reviewed in RAM only. Review integrity/provenance and acknowledge before preparation.";
}
async function fetchSelected() {
    const selected = selection.value;
    if (!selected || busy.value) return;
    clearArtifact();
    await operation(
        "Fetching the whole opaque archive directly; no extraction, installation or flashing.",
        async (signal) => {
            const result = await fetchArtifact(selected, signal);
            return () => publishReview(result);
        },
    );
}
async function localSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file || busy.value) return;
    const selected = selection.value;
    clearArtifact();
    await operation("Capturing a bounded local artifact snapshot and computing SHA-256; no upload.", async (signal) => {
        const result = await inspectLocalArtifact(file, selected, signal);
        return () => publishReview(result);
    });
}
function selectionCancelled() {
    if (!busy.value)
        status.value = "Local selection cancelled. Previous artifact review and prepared output unchanged.";
}
function prepare() {
    if (busy.value || !review.value) return;
    errorMessage.value = "";
    try {
        prepared.value = prepareArtifactDownload(review.value, {
            reviewed: reviewed.value,
            outsideSource: outsideSource.value,
        });
        status.value =
            "Unchanged opaque bytes prepared in RAM. Download is a separate action; nothing saved or installed.";
    } catch (error) {
        prepared.value = undefined;
        errorMessage.value = error instanceof Error ? error.message : "Artifact preparation failed.";
    }
}
async function download() {
    const result = prepared.value;
    if (!result || busy.value) return;
    await operation(
        "Requesting an unchanged artifact download; destination and completion remain unconfirmed.",
        async () => {
            await downloadOriginal({
                name: result.filename,
                size: result.blob.size,
                type: result.blob.type,
                async getBlob() {
                    return result.blob;
                },
            });
            return () => {
                status.value =
                    "Browser download requested, not confirmed saved. Verify it outside the source/radio. Nothing installed or flashed.";
            };
        },
        false,
    );
}
function clear() {
    if (busy.value) return;
    clearArtifact();
    errorMessage.value = "";
    status.value = "Artifact snapshot/review/prepared bytes released. No local or radio file changed.";
}
function cancel() {
    status.value =
        "Cancellation requested. A local snapshot/SHA-256 operation may need to finish; no partial result will be published.";
    controller?.abort();
}
onBeforeUnmount(() => {
    disposed = true;
    generation++;
    controller?.abort();
    clearArtifact();
});
</script>

<template>
    <section aria-labelledby="downloads-heading" class="mt-8 space-y-3 rounded-md border border-default p-4">
        <h2 id="downloads-heading" class="text-xl font-semibold">Official downloads (review only)</h2>
        <p>
            Explicit anonymous requests to public EdgeTX GitHub releases/raw metadata only; GitHub sees normal network
            details and selected catalog/tag/asset URLs. No credentials, referrer, profiles, configuration or radio
            identifiers are sent. No automatic requests/retries/updates, proxy, installation or flashing.
        </p>
        <p>
            This catalog does not extend the Pocket ELRS/v2.12.4 configuration codec or identify a physical radio.
            Release version, SD target claims, byte integrity and actual hardware/RF compatibility are separate.
        </p>
        <label for="download-catalog-kind" class="block">Official catalog</label>
        <select id="download-catalog-kind" v-model="kind" :disabled="busy">
            <option value="firmware">Firmware (whole multi-target archives, no target qualification)</option>
            <option value="sdcard">SD card packs (Pocket manifest mapping only)</option>
        </select>
        <div class="flex flex-wrap gap-2">
            <UButton :disabled="busy" @click="catalog(1)">Load first stable release page</UButton>
            <UButton :disabled="busy || !loaded || page <= 1" @click="catalog(page - 1)">Previous release page</UButton>
            <UButton :disabled="busy || !loaded || page >= DOWNLOAD_LIMITS.pages" @click="catalog(page + 1)"
                >Next release page</UButton
            >
        </div>
        <p>
            Page {{ loaded ? page : "not loaded" }}; up to 20 releases/request, 50 manually requested pages, no cached
            page history.
        </p>
        <label for="download-release" class="block">Selected stable release (metadata, not compatibility)</label>
        <select id="download-release" v-model="releaseId" :disabled="busy">
            <option value="">No selected release</option>
            <option v-for="row in releases" :key="row.id" :value="String(row.id)">{{ row.tag }}</option>
        </select>
        <template v-if="release">
            <a
                :href="release.url"
                target="_blank"
                rel="noopener noreferrer"
                referrerpolicy="no-referrer"
                class="underline"
                >Official release page (external)</a
            >
            <p v-if="kind === 'firmware'">
                Only the release's whole edgetx-firmware ZIP is offered. Embedded firmware manifests/binaries are not
                inspected or extracted by opaque review. A separate pinned v2.12.4 Pocket member action is available
                only after a matching review; no ELRS/CC2500 or physical hardware compatibility is qualified.
                {{ release.assets.length ? "" : "No supported whole firmware archive in this release." }}
            </p>
            <template v-else>
                <UButton :disabled="busy" @click="sdTargets">Load selected release SD targets</UButton>
                <p v-if="targetsLoaded">
                    {{ unsupportedTargets }} other manifest target(s) remain unsupported here. No board/USB/filename
                    inference.
                </p>
                <label for="download-target" class="block"
                    >Selected claimed SD target (not physical identification)</label
                >
                <select id="download-target" v-model="targetPrefix" :disabled="busy">
                    <option value="">No selected SD target</option>
                    <option v-for="row in targets" :key="row.prefix" :value="row.prefix">
                        {{ row.name }} / {{ row.prefix }}
                    </option>
                </select>
            </template>
        </template>
        <label for="download-asset" class="block">Selected official archive</label>
        <select id="download-asset" v-model="assetId" :disabled="busy">
            <option value="">No selected archive</option>
            <option v-for="row in availableAssets" :key="row.id" :value="String(row.id)">
                {{ row.name }} / {{ row.size }} bytes
            </option>
        </select>
        <template v-if="asset">
            <p>
                Catalog bytes: {{ asset.size }}. Published GitHub SHA-256:
                {{ asset.sha256 ?? "absent (computed local hash is not published verification)" }}.
            </p>
            <a
                :href="asset.url"
                target="_blank"
                rel="noopener noreferrer"
                referrerpolicy="no-referrer"
                class="underline"
                >Official asset link (external, bypasses app review)</a
            >
            <p>
                This external link may download directly under browser control. It does not go through app preparation
                or establish integrity. Save offline away from source/radio, then explicitly select that local file
                below to compare it with the still-selected catalog asset. No hidden fallback if direct fetch fails
                CORS.
            </p>
            <p v-if="oversized" role="alert">
                This asset exceeds 64 MiB. In-app fetch/local review is blocked; external downloads are not
                app-verified.
            </p>
            <UButton :disabled="busy || oversized" @click="fetchSelected"
                >Fetch selected whole archive for review</UButton
            >
        </template>
        <label for="download-local-artifact" class="block">Review local artifact (read-only, no upload)</label>
        <input
            id="download-local-artifact"
            type="file"
            :disabled="busy || oversized"
            @change="localSelected"
            @cancel="selectionCancelled"
        />
        <p>
            {{
                selection
                    ? "Local bytes will be compared with the explicitly selected catalog size and published SHA-256, if present."
                    : "No catalog asset selected: local provenance, target and compatibility remain unknown; a computed hash alone verifies no publisher claim."
            }}
        </p>
        <p>
            Limits: 2 MiB metadata/response, 128 assets/release, 256 SD target tuples; 64 MiB per artifact. Network
            timeouts: 30 s metadata / 120 s artifact. Snapshot/hash buffers can coexist in RAM.
        </p>
        <UButton v-if="busy && cancellable" @click="cancel">Cancel download operation</UButton>
        <section
            v-if="review"
            aria-label="Artifact integrity review"
            class="space-y-2 rounded-md border border-default p-3"
        >
            <p>
                {{ review.filename }} / {{ review.blob.size }} bytes /
                {{ review.source === "local" ? "explicit local snapshot" : "direct official URL fetch" }}.
            </p>
            <p>Computed SHA-256: {{ review.sha256 }}</p>
            <p v-if="review.selection">
                Compared catalog: {{ review.selection.release.kind }} {{ review.selection.release.tag }} /
                {{ review.selection.asset.name }}.
            </p>
            <p v-if="review.integrity === 'published-sha256-match'">
                Byte size and published GitHub SHA-256 match. This is integrity against selected metadata, not a vendor
                signature or hardware/RF compatibility proof.
            </p>
            <p v-else-if="review.integrity === 'size-only'">
                Size matches only; no published SHA-256. Integrity remains unverified; the computed hash is
                informational.
            </p>
            <p v-else>
                Unattributed local artifact: unknown provenance and unverified integrity. No publisher, release or
                target is inferred from its name or contents.
            </p>
            <p>Opaque bytes only. No ZIP/content validation, compatibility qualification, installation or flashing.</p>
            <label class="block"
                ><input id="download-reviewed" v-model="reviewed" type="checkbox" :disabled="busy" /> I reviewed
                provenance/integrity limits and unknown hardware/RF compatibility; this is not a vendor
                signature.</label
            >
            <label class="block"
                ><input id="download-outside-source" v-model="outsideSource" type="checkbox" :disabled="busy" /> Save
                offline away from the source/radio/SD card; browser download does not confirm saving or
                installation.</label
            >
            <div class="flex flex-wrap gap-2">
                <UButton :disabled="busy || !reviewed || !outsideSource" @click="prepare"
                    >Prepare unchanged artifact</UButton
                >
                <UButton :disabled="busy || !prepared || !reviewed || !outsideSource" @click="download"
                    >Download reviewed artifact</UButton
                >
                <UButton :disabled="busy" @click="clear">Release artifact from RAM</UButton>
            </div>
        </section>
        <FirmwareMemberPanel :artifact="review" :busy="artifactBusy" @busy="firmwareBusy = $event" />
        <p role="status" aria-label="Official download status">{{ status }}</p>
        <p v-if="errorMessage" role="alert">{{ errorMessage }}</p>
    </section>
</template>
