import { isMap, isScalar, isSeq, parseDocument } from "yaml";
import { fieldRule, NativeCodecError } from "../../domain/edgetx/fields";
import type { NativePath } from "../../domain/edgetx/fields";
import { inspectNativeYaml } from "../../domain/edgetx/nativeYaml";
import { POCKET_2_12_4 as profile } from "../../domain/edgetx/profile";
import { inspectModelInputs } from "./modelInputs";

// Offline qualification tooling only; this does not widen native export ownership.
export function compareModelInputQualification(expectedBytes: Uint8Array, returnedBytes: Uint8Array): void {
    const documents = [expectedBytes, returnedBytes].map((bytes, index) => {
        const document = inspectNativeYaml(bytes, { profileId: profile.id });
        if (document.kind !== "model" || document.mode !== "verification-only")
            throw new NativeCodecError(
                "inputs-qualification-document",
                `${index === 0 ? "Expected candidate" : "Supplied reexport"} is not a qualified native model (${document.diagnostics[0]?.code ?? "unsupported-kind"}).`,
                document.diagnostics[0]?.path,
            );
        if (!inspectModelInputs(document, profile.id).editable)
            throw new NativeCodecError(
                "inputs-qualification-context",
                `${index === 0 ? "Expected candidate" : "Supplied reexport"} lacks qualified ordered Inputs context.`,
                ["expoData"],
            );
        return document;
    });
    const [expected, returned] = documents;
    if (!expected || !returned) throw new Error("Two qualified model documents are required.");

    function mismatch(path: NativePath, reason: string): never {
        throw new NativeCodecError("inputs-qualification-mismatch", reason, path);
    }
    function compare(before: unknown, after: unknown, path: NativePath): void {
        if (isMap(before) && isMap(after)) {
            const entries = (node: typeof before) =>
                new Map(
                    node.items.map((pair) => {
                        if (!isScalar(pair.key) || typeof pair.key.value !== "string")
                            throw new Error("Qualified mappings require scalar string keys.");
                        return [pair.key.value, pair.value] as const;
                    }),
                );
            const beforeEntries = entries(before);
            const afterEntries = entries(after);
            for (const [key, value] of beforeEntries) {
                if (!afterEntries.has(key)) mismatch([...path, key], "An existing field or container is missing.");
                compare(value, afterEntries.get(key), [...path, key]);
            }
            for (const key of afterEntries.keys())
                if (!beforeEntries.has(key)) mismatch([...path, key], "An unexpected field or container was added.");
        } else if (isSeq(before) && isSeq(after)) {
            if (before.items.length !== after.items.length) mismatch(path, "The ordered sequence length changed.");
            before.items.forEach((value, index) => compare(value, after.items[index], [...path, index]));
        } else if (isScalar(before) && isScalar(after)) {
            const beforeValue = fieldRule("model", path) ? expected.field(path).value : before.value;
            const afterValue = fieldRule("model", path) ? returned.field(path).value : after.value;
            if (JSON.stringify(beforeValue) !== JSON.stringify(afterValue))
                mismatch(path, "A typed field or preserved scalar changed.");
        } else if (before !== null || after !== null) {
            mismatch(path, "A scalar/container shape changed.");
        }
    }
    const trees = [expectedBytes, returnedBytes].map((bytes) =>
        parseDocument(new TextDecoder().decode(bytes), {
            schema: "failsafe",
            version: "1.2",
            stringKeys: true,
            uniqueKeys: false,
        }),
    );
    compare(trees[0]?.contents, trees[1]?.contents, []);
}
