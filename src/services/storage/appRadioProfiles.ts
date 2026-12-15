import { parseAppRadioProfiles, serializeAppRadioProfiles } from "../../features/radio/appRadioProfiles";
import type { AppRadioProfile } from "../../features/radio/appRadioProfiles";

export const APP_RADIO_PROFILES_KEY = "edgetx-app-radio-profiles-v1";
type ProfileStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type StorageAccess = () => ProfileStorage;
const browserStorage: StorageAccess = () => window.localStorage;
function storage(consent: boolean, access: StorageAccess) {
    if (!consent)
        throw new Error("Explicit local app-profile storage consent is required; retained data was not accessed.");
    return access();
}
export function loadAppRadioProfiles(consent: boolean, access: StorageAccess = browserStorage) {
    const host = storage(consent, access);
    const raw = host.getItem(APP_RADIO_PROFILES_KEY);
    return Object.freeze({ raw, profiles: raw === null ? Object.freeze([]) : parseAppRadioProfiles(raw) });
}
export function saveAppRadioProfiles(
    profiles: readonly AppRadioProfile[],
    expectedRaw: string | null,
    consent: boolean,
    access: StorageAccess = browserStorage,
) {
    const host = storage(consent, access);
    const raw = serializeAppRadioProfiles(profiles);
    if (host.getItem(APP_RADIO_PROFILES_KEY) !== expectedRaw)
        throw new Error("Retained app profiles changed since load/save. Explicitly reload before replacing them.");
    host.setItem(APP_RADIO_PROFILES_KEY, raw);
    if (host.getItem(APP_RADIO_PROFILES_KEY) !== raw)
        throw new Error("App profile storage readback failed; retention is unconfirmed. Reload before retrying.");
    return raw;
}
export function deleteRetainedAppRadioProfiles(
    consent: boolean,
    confirmed: boolean,
    access: StorageAccess = browserStorage,
) {
    const host = storage(consent, access);
    if (!confirmed)
        throw new Error("Explicit deletion confirmation is required; retained app profiles were not removed.");
    host.removeItem(APP_RADIO_PROFILES_KEY);
    if (host.getItem(APP_RADIO_PROFILES_KEY) !== null)
        throw new Error("Retained app profile deletion could not be verified.");
}
