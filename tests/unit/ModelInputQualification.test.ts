import { describe, expect, it } from "vitest";
import { compareModelInputQualification } from "../../src/features/models/modelInputQualification";

const bytes = (text: string) => new TextEncoder().encode(text);
const row = (source: string, weight: number) =>
    ` -\n   mode: 3\n   chn: 0\n   scale: 0\n   trimSource: 0\n   curve: {type: 1, value: 0}\n   name: ""\n   srcRaw: ${source}\n   weight: ${weight}\n   offset: 0\n   swtch: NONE\n   flightModes: 000000000\n`;
const head = "semver: 2.12.4\nheader: {name: Trainer}\nfuture: {empty: [], value: private-context}\nexpoData:\n";
const text = head + row("Ail", 100) + row("Ele", 50);
const compare = (returned: string, expected = text) => compareModelInputQualification(bytes(expected), bytes(returned));

describe("offline Inputs qualification data comparison", () => {
    it("accepts formatting and typed numeric spellings without claiming Companion origin", () => {
        compare(text);
        compare(
            text
                .replace("header: {name: Trainer}", 'header: {name: "Trainer"} # formatting only')
                .replace("weight: 100", 'weight: "0100"')
                .replace("offset: 0", "offset: -0")
                .replace("future: {empty: [], value: private-context}", "future: {value: private-context, empty: []}")
                .replaceAll("\n", "\r\n"),
        );
    });

    it.each([
        ["srcRaw: Ail", "srcRaw: Rud", "srcRaw"],
        ["weight: 100", "weight: 75", "weight"],
        ["weight: 100", "weight: gv(0)", "weight"],
        ["offset: 0", "offset: -10", "offset"],
        ["swtch: NONE", "swtch: SB0", "swtch"],
        ["flightModes: 000000000", "flightModes: 001000000", "flightModes"],
        ["chn: 0", "chn: 1", "expoData"],
        ["mode: 3", "mode: 1", "mode"],
        ["scale: 0", "scale: 00", "scale"],
        ["trimSource: 0", "trimSource: 1", "trimSource"],
        ["type: 1", "type: 2", "type"],
        ["value: 0", "value: 25", "value"],
        ['name: ""', "name: Changed", "name"],
        ["name: Trainer", "name: Changed", "name"],
    ])("rejects changed owned values or preserved context: %s", (before, after, path) => {
        try {
            compare(text.replace(before, after));
            expect.fail("Changed qualification data was accepted.");
        } catch (error) {
            expect(error).toMatchObject({ path: expect.arrayContaining([path]) });
        }
    });

    it("rejects same-channel reorderings, added/deleted rows and missing fields without defaults", () => {
        for (const returned of [
            head + row("Ele", 50) + row("Ail", 100),
            head + row("Ail", 100),
            text + row("Rud", 25),
            text.replace("   offset: 0\n", ""),
            text.replace("   curve: {type: 1, value: 0}\n", ""),
            text.replace("   offset: 0\n", "   offset: 0\n   unexpected: 0\n"),
        ])
            expect(() => compare(returned)).toThrow();
    });

    it("retains unknown fields, scalar presence and empty container types without value dumps", () => {
        for (const returned of [
            text.replace("private-context", "different-private-value"),
            text.replace("empty: []", "empty: {}"),
            text.replace("empty: []", "empty:"),
            text.replace("future: {empty: [], value: private-context}\n", ""),
            text.replace("expoData:", "newDefault: 0\nexpoData:"),
        ]) {
            expect(() => compare(returned)).toThrow();
            try {
                compare(returned);
            } catch (error) {
                expect(String(error)).not.toMatch(/private-context|different-private-value/);
            }
        }
    });

    it("fails closed on malformed, ambiguous, unqualified and oversized native documents", () => {
        for (const returned of [
            "",
            text.replace("2.12.4", "2.12.3"),
            text.replace("mode: 3", "mode: 0"),
            text.replace("srcRaw: Ail", "srcRaw: I0"),
            text.replace("weight: 100", "weight: 101"),
            text.replace("flightModes: 000000000", "flightModes: 0"),
            text.replace("header: {name: Trainer}", "header: {name: Trainer, name: Duplicate}"),
            text + "[",
            text + "#".repeat(1024 * 1024),
        ])
            expect(() => compare(returned)).toThrow();
        expect(() => compareModelInputQualification(bytes(text), new Uint8Array([0xff]))).toThrow();
        expect(() => compare(text, "")).toThrow("Expected candidate");
    });
});
