import { isSeq, parseDocument } from "yaml";
import { NativeCodecError } from "../../domain/edgetx/fields";
import { NATIVE_YAML_LIMITS } from "../../domain/edgetx/nativeYaml";
import { compareModelInputQualification } from "./modelInputQualification";

export function compareEmptyMixesQualification(expectedBytes: Uint8Array, returnedBytes: Uint8Array): void {
    if (expectedBytes.length > NATIVE_YAML_LIMITS.bytes || returnedBytes.length > NATIVE_YAML_LIMITS.bytes)
        throw new NativeCodecError(
            "mix-workbench-empty-limit",
            "Empty Mixes comparison requires model bytes within 1 MiB.",
        );
    const parse = (bytes: Uint8Array) =>
        parseDocument(new TextDecoder().decode(bytes), { schema: "failsafe", version: "1.2", stringKeys: true });
    const expected = parse(expectedBytes);
    const returned = parse(returnedBytes);
    const sequence = expected.get("mixData", true);
    if (
        expected.errors.length ||
        returned.errors.length ||
        !isSeq(sequence) ||
        sequence.items.length ||
        returned.has("mixData")
    )
        throw new NativeCodecError(
            "mix-workbench-empty-policy",
            "Only an expected empty Mixes sequence and a returned omitted mixData key admit this comparison.",
            ["mixData"],
        );
    expected.delete("mixData");
    compareModelInputQualification(new TextEncoder().encode(expected.toString()), returnedBytes);
}
