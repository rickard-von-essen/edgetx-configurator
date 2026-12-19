import { CST, isMap, isScalar, isSeq, parseDocument } from "yaml";
import { NativeCodecError } from "../../domain/edgetx/fields";
import type { ModelInputLine } from "./modelInputs";

export interface CapturedInputLine {
    readonly id: number;
    readonly originIndex: number;
    readonly channel: string;
    readonly fragment: string;
    readonly bytes: number;
    readonly channelStart: number;
    readonly channelEnd: number;
}

export function captureInputLineSource(text: string, rows: readonly ModelInputLine[]) {
    const document = parseDocument(text, {
        schema: "failsafe",
        version: "1.2",
        stringKeys: true,
        keepSourceTokens: true,
        uniqueKeys: false,
    });
    const sequence = document.get("expoData", true);
    if (!isSeq(sequence) || sequence.srcToken?.type !== "block-seq" || !sequence.range)
        throw new NativeCodecError(
            "input-lines-shape",
            "Line operations require a captured block sequence; flow or ambiguous shapes remain read-only.",
            ["expoData"],
        );
    const token = sequence.srcToken;
    const firstOffset = token.items[0]?.start[0]?.offset;
    if (firstOffset === undefined || token.items.length !== rows.length)
        throw new NativeCodecError("input-lines-shape", "The captured line boundaries are incomplete.", ["expoData"]);
    const start = text.lastIndexOf("\n", firstOffset - 1) + 1;
    const indentation = text.slice(start, firstOffset);
    if (!/^ *$/u.test(indentation) || indentation.length !== token.indent)
        throw new NativeCodecError("input-lines-shape", "The captured sequence indentation is unsupported.", [
            "expoData",
        ]);
    const prefix = text.slice(0, start);
    const tail = text.slice(sequence.range[2]);
    const encoder = new TextEncoder();
    const lines = Object.freeze(
        token.items.map((item, index): CapturedInputLine => {
            const fragment =
                (index === 0 ? indentation : "") +
                CST.stringify({ type: "block-seq", offset: token.offset, indent: token.indent, items: [item] });
            if (
                item.value?.type !== "block-map" ||
                !fragment.startsWith(`${indentation}-`) ||
                !/\r?\n$/u.test(fragment)
            )
                throw new NativeCodecError(
                    "input-lines-shape",
                    "Each line requires a consistently indented block mapping with a terminating newline; ambiguous leading trivia remains read-only.",
                    ["expoData", index],
                );
            const node = sequence.items[index];
            const channel = isMap(node) ? node.get("chn", true) : undefined;
            const fragmentStart = index === 0 ? start : item.start[0]?.offset;
            if (
                !isScalar(channel) ||
                !channel.range ||
                fragmentStart === undefined ||
                channel.range[0] < fragmentStart ||
                channel.range[1] > fragmentStart + fragment.length
            )
                throw new NativeCodecError("input-lines-shape", "The captured channel scalar range is unavailable.", [
                    "expoData",
                    index,
                    "chn",
                ]);
            return Object.freeze({
                id: index,
                originIndex: index,
                channel: rows[index]!.channel!,
                fragment,
                bytes: encoder.encode(fragment).length,
                channelStart: channel.range[0] - fragmentStart,
                channelEnd: channel.range[1] - fragmentStart,
            });
        }),
    );
    if (prefix + lines.map((line) => line.fragment).join("") + tail !== text)
        throw new NativeCodecError("input-lines-shape", "Captured line fragments do not preserve the exact source.", [
            "expoData",
        ]);
    return Object.freeze({
        prefix,
        tail,
        indentation,
        newline: /\r\n$/u.test(lines[0]!.fragment) ? "\r\n" : "\n",
        fixedBytes: encoder.encode(prefix).length + encoder.encode(tail).length,
        lines,
    });
}
