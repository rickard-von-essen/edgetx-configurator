import { POCKET_2_12_4 } from "../../domain/edgetx/profile";
import { parseBoundedJson } from "../../services/storage/boundedJson";

export const APP_RADIO_PROFILE_LIMITS = Object.freeze({ profiles: 20, bytes: 16 * 1024, aliasCharacters: 40 });
export interface AppRadioProfile {
    readonly id: string;
    readonly alias: string;
    readonly formatContext: string;
    readonly speakerVolume: number | null;
}
function object(value: unknown): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value))
        throw new Error("An app profile object is required.");
    return value as Record<string, unknown>;
}
function keys(value: Record<string, unknown>, expected: readonly string[]) {
    if (Object.keys(value).length !== expected.length || expected.some((key) => !Object.hasOwn(value, key)))
        throw new Error("Unknown or missing app profile schema fields; stored data was not reset.");
}
export function validateAppRadioProfiles(value: unknown): readonly AppRadioProfile[] {
    if (!Array.isArray(value) || value.length > APP_RADIO_PROFILE_LIMITS.profiles)
        throw new Error("App profiles must contain at most 20 entries.");
    const ids = new Set<string>();
    const aliases = new Set<string>();
    return Object.freeze(
        value.map((item): AppRadioProfile => {
            const profile = object(item);
            keys(profile, ["id", "alias", "formatContext", "speakerVolume"]);
            if (
                typeof profile.id !== "string" ||
                !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u.test(profile.id) ||
                ids.has(profile.id)
            )
                throw new Error("Each app profile requires a unique UUID.");
            if (
                typeof profile.alias !== "string" ||
                !profile.alias.length ||
                [...profile.alias].length > APP_RADIO_PROFILE_LIMITS.aliasCharacters ||
                profile.alias.trim() !== profile.alias ||
                /\p{Cc}/u.test(profile.alias) ||
                new TextDecoder().decode(new TextEncoder().encode(profile.alias)) !== profile.alias
            )
                throw new Error(
                    "Use a nonempty app alias of at most 40 characters, without edge whitespace or control characters.",
                );
            const aliasKey = profile.alias.normalize("NFC").toLowerCase();
            if (aliases.has(aliasKey))
                throw new Error("App profile aliases must be distinct (case/NFC); no entry was merged.");
            if (profile.formatContext !== POCKET_2_12_4.id)
                throw new Error("Unsupported app profile format context; no conversion was attempted.");
            if (
                profile.speakerVolume !== null &&
                (typeof profile.speakerVolume !== "number" ||
                    !Number.isSafeInteger(profile.speakerVolume) ||
                    profile.speakerVolume < POCKET_2_12_4.speakerVolumeMin ||
                    profile.speakerVolume > POCKET_2_12_4.speakerVolumeMax)
            )
                throw new Error("An app profile volume must be null or a native integer -12..11.");
            ids.add(profile.id);
            aliases.add(aliasKey);
            return Object.freeze({
                id: profile.id,
                alias: profile.alias,
                formatContext: profile.formatContext,
                speakerVolume: profile.speakerVolume,
            });
        }),
    );
}
export function serializeAppRadioProfiles(profiles: readonly AppRadioProfile[]): string {
    const checked = validateAppRadioProfiles(profiles);
    const encoded = JSON.stringify({ format: "edgetx-app-radio-profiles", version: 1, profiles: checked });
    if (new TextEncoder().encode(encoded).length > APP_RADIO_PROFILE_LIMITS.bytes)
        throw new Error("App profile storage exceeds its 16 KiB bound.");
    return encoded;
}
export function parseAppRadioProfiles(text: string): readonly AppRadioProfile[] {
    if (
        text.length > APP_RADIO_PROFILE_LIMITS.bytes ||
        new TextEncoder().encode(text).length > APP_RADIO_PROFILE_LIMITS.bytes
    )
        throw new Error("Retained app profiles exceed the 16 KiB bound; stored data was not reset.");
    const data = object(parseBoundedJson(text, 512, 4));
    keys(data, ["format", "version", "profiles"]);
    if (data.format !== "edgetx-app-radio-profiles" || data.version !== 1)
        throw new Error("Unsupported app profile schema/version; stored data was not reset.");
    return validateAppRadioProfiles(data.profiles);
}
