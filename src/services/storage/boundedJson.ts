export class BoundedJsonError extends Error {
    constructor(
        readonly kind: "invalid" | "limit",
        message: string,
    ) {
        super(message);
        this.name = "BoundedJsonError";
    }
}

export function parseBoundedJson(text: string, maxNodes: number, maxDepth: number): unknown {
    if (
        !Number.isSafeInteger(maxNodes) ||
        maxNodes < 1 ||
        !Number.isSafeInteger(maxDepth) ||
        maxDepth < 0 ||
        maxDepth > 64
    )
        throw new RangeError("Explicit finite JSON node/depth limits are required.");
    const invalid = (message: string): never => {
        throw new BoundedJsonError("invalid", message);
    };
    let cursor = 0;
    let nodes = 0;
    const number = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
    function whitespace() {
        while (/[ \t\r\n]/.test(text[cursor] ?? "") && cursor < text.length) cursor++;
    }
    function string(): string {
        const start = cursor++;
        while (cursor < text.length) {
            const char = text[cursor++];
            if (char === "\\") cursor++;
            else if (char === '"') {
                try {
                    const value: unknown = JSON.parse(text.slice(start, cursor));
                    if (typeof value === "string") return value;
                } catch {
                    invalid("invalid JSON string.");
                }
            }
        }
        return invalid("unterminated JSON string.");
    }
    function value(depth: number): unknown {
        whitespace();
        if (++nodes > maxNodes || depth > maxDepth)
            throw new BoundedJsonError("limit", "JSON exceeds its node or nesting limit.");
        const char = text[cursor];
        if (char === '"') return string();
        if (char === "{" || char === "[") {
            cursor++;
            const object: Record<string, unknown> = Object.create(null);
            const array: unknown[] = [];
            const close = char === "{" ? "}" : "]";
            whitespace();
            if (text[cursor] === close) {
                cursor++;
                return char === "{" ? object : array;
            }
            while (cursor < text.length) {
                if (char === "{") {
                    whitespace();
                    if (text[cursor] !== '"') invalid("object key expected.");
                    if (++nodes > maxNodes) throw new BoundedJsonError("limit", "JSON exceeds its node limit.");
                    const key = string();
                    if (Object.hasOwn(object, key)) invalid("duplicate JSON object key.");
                    whitespace();
                    if (text[cursor++] !== ":") invalid("object separator expected.");
                    object[key] = value(depth + 1);
                } else array.push(value(depth + 1));
                whitespace();
                if (text[cursor] === close) {
                    cursor++;
                    return char === "{" ? object : array;
                }
                if (text[cursor++] !== ",") invalid("array/object separator expected.");
            }
            return invalid("unterminated JSON container.");
        }
        for (const [token, result] of [
            ["true", true],
            ["false", false],
            ["null", null],
        ] as const) {
            if (text.startsWith(token, cursor)) {
                cursor += token.length;
                return result;
            }
        }
        number.lastIndex = cursor;
        const match = number.exec(text);
        if (!match) return invalid("invalid JSON value.");
        cursor = number.lastIndex;
        const result = Number(match[0]);
        if (!Number.isFinite(result)) invalid("non-finite JSON number.");
        return result;
    }
    const result = value(0);
    whitespace();
    if (cursor !== text.length) invalid("trailing JSON data.");
    return result;
}
