import { describe, expect, it, vi } from "vitest";
import {
    parseAppRadioProfiles,
    serializeAppRadioProfiles,
    validateAppRadioProfiles,
} from "../../src/features/radio/appRadioProfiles";
import {
    APP_RADIO_PROFILES_KEY,
    deleteRetainedAppRadioProfiles,
    loadAppRadioProfiles,
    saveAppRadioProfiles,
} from "../../src/services/storage/appRadioProfiles";
import { POCKET_2_12_4 } from "../../src/domain/edgetx/profile";

const profile = {
    id: "00000000-0000-0000-0000-000000000001",
    alias: "Bench Pocket",
    formatContext: POCKET_2_12_4.id,
    speakerVolume: 4,
};
function storage() {
    const data = new Map<string, string>();
    return {
        data,
        getItem: vi.fn((key: string) => data.get(key) ?? null),
        setItem: vi.fn((key: string, value: string) => {
            data.set(key, value);
        }),
        removeItem: vi.fn((key: string) => {
            data.delete(key);
        }),
    };
}
describe("minimal consented app radio profiles", () => {
    it("retains only the strict allowed profile fields and round-trips immutable bounded data", () => {
        const raw = serializeAppRadioProfiles([
            profile,
            { ...profile, id: "00000000-0000-0000-0000-000000000002", alias: "No volume", speakerVolume: null },
        ]);
        const parsed = parseAppRadioProfiles(raw);
        expect(parsed).toEqual([
            profile,
            { ...profile, id: "00000000-0000-0000-0000-000000000002", alias: "No volume", speakerVolume: null },
        ]);
        expect(Object.keys(parsed[0]!)).toEqual(["id", "alias", "formatContext", "speakerVolume"]);
        expect(Object.isFrozen(parsed[0])).toBe(true);
        expect(Object.isFrozen(parsed)).toBe(true);
        expect(new TextEncoder().encode(raw).length).toBeLessThan(16 * 1024);
    });
    it("rejects unknown/sensitive schema fields, duplicates, versions, invalid bounds and malformed text without reset", () => {
        for (const value of [
            [{ ...profile, calibration: "must not retain" }],
            [{ ...profile, speakerVolume: 12 }],
            [{ ...profile, speakerVolume: 4.5 }],
            [{ ...profile, formatContext: "unqualified" }],
            [{ ...profile, alias: " " }],
            [{ ...profile, alias: "x".repeat(41) }],
            [{ ...profile, alias: "\ud800" }],
            [profile, profile],
            [profile, { ...profile, id: "00000000-0000-0000-0000-000000000002", alias: "BENCH POCKET" }],
            Array.from({ length: 21 }, (_, index) => ({
                ...profile,
                id: `00000000-0000-0000-0000-${String(index).padStart(12, "0")}`,
                alias: `Bench ${index}`,
            })),
        ])
            expect(() => validateAppRadioProfiles(value)).toThrow();
        const raw = serializeAppRadioProfiles([profile]);
        for (const text of [
            raw.replace('"version":1', '"version":2'),
            raw.replace('"version":1', '"version":1,"\\u0076ersion":1'),
            raw.replace('"profiles":', '"extra":true,"profiles":'),
            "x".repeat(16 * 1024 + 1),
            "{broken",
        ])
            expect(() => parseAppRadioProfiles(text)).toThrow();
    });
    it("does not obtain or access storage without consent for load/save/delete", () => {
        const host = storage();
        const access = vi.fn(() => host);
        expect(() => loadAppRadioProfiles(false, access)).toThrow("consent");
        expect(() => saveAppRadioProfiles([profile], null, false, access)).toThrow("consent");
        expect(() => deleteRetainedAppRadioProfiles(false, true, access)).toThrow("consent");
        expect(access).not.toHaveBeenCalled();
        expect(host.getItem).not.toHaveBeenCalled();
        expect(host.setItem).not.toHaveBeenCalled();
    });
    it("requires explicit load/save/delete and reports conflicts or incomplete retention/deletion readback", () => {
        const host = storage();
        expect(loadAppRadioProfiles(true, () => host)).toEqual({ raw: null, profiles: [] });
        const raw = saveAppRadioProfiles([profile], null, true, () => host);
        expect(host.data.size).toBe(1);
        expect(host.data.get(APP_RADIO_PROFILES_KEY)).toBe(raw);
        expect(loadAppRadioProfiles(true, () => host).profiles).toEqual([profile]);
        host.data.set(APP_RADIO_PROFILES_KEY, "externally changed");
        expect(() => saveAppRadioProfiles([], raw, true, () => host)).toThrow("changed since load");
        expect(host.data.get(APP_RADIO_PROFILES_KEY)).toBe("externally changed");
        expect(() => deleteRetainedAppRadioProfiles(true, false, () => host)).toThrow("confirmation");
        deleteRetainedAppRadioProfiles(true, true, () => host);
        expect(host.data.size).toBe(0);
        host.setItem.mockImplementation(() => {});
        expect(() => saveAppRadioProfiles([profile], null, true, () => host)).toThrow("readback failed");
        host.data.set(APP_RADIO_PROFILES_KEY, raw);
        host.removeItem.mockImplementation(() => {});
        expect(() => deleteRetainedAppRadioProfiles(true, true, () => host)).toThrow("could not be verified");
    });
    it("surfaces denied/quota/corrupt storage rather than silently using an empty success state", () => {
        const host = storage();
        host.data.set(APP_RADIO_PROFILES_KEY, "{broken");
        expect(() => loadAppRadioProfiles(true, () => host)).toThrow();
        expect(host.data.get(APP_RADIO_PROFILES_KEY)).toBe("{broken");
        expect(() =>
            loadAppRadioProfiles(true, () => {
                throw new DOMException("Denied", "SecurityError");
            }),
        ).toThrow("Denied");
        host.data.clear();
        host.setItem.mockImplementation(() => {
            throw new DOMException("Quota", "QuotaExceededError");
        });
        expect(() => saveAppRadioProfiles([profile], null, true, () => host)).toThrow("Quota");
    });
});
