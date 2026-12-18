import { constants } from "node:fs";
import { open, realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

function inside(directory, path) {
    const location = relative(directory, path);
    return !location || (!isAbsolute(location) && location !== ".." && !location.startsWith(`..${sep}`));
}
export async function resolvePrivateReexportDirectory(root, path) {
    if (!isAbsolute(path)) throw new Error("The reexport directory must be an absolute path.");
    const directory = await realpath(path);
    if (inside(root, directory))
        throw new Error("Private reexports must be retained outside the repository, including symlink targets.");
    if (!(await stat(directory)).isDirectory()) throw new Error("The reexport path must be a directory.");
    return directory;
}
export async function readPrivateModelReexport(directory, root, name, maximum) {
    let handle;
    try {
        const path = resolve(directory, name);
        const target = await realpath(path);
        if (!inside(directory, target) || inside(root, target))
            throw new Error("File symlink targets must stay inside the private directory and outside the repository.");
        const before = await stat(target);
        if (!before.isFile() || before.size > maximum)
            throw new Error("Reexport must be a regular native model file of at most 1 MiB.");
        handle = await open(target, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
        const info = await handle.stat();
        if (
            !info.isFile() ||
            info.size > maximum ||
            before.ino !== info.ino ||
            before.dev !== info.dev ||
            before.size !== info.size ||
            before.mtimeMs !== info.mtimeMs ||
            before.ctimeMs !== info.ctimeMs
        )
            throw new Error("Reexport changed before reading; keep the file unchanged and retry.");
        const bytes = Buffer.alloc(maximum + 1);
        let length = 0;
        while (length < bytes.length) {
            const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length);
            if (!bytesRead) break;
            length += bytesRead;
        }
        const after = await handle.stat();
        const atPath = await stat(target);
        if (
            length > maximum ||
            length !== info.size ||
            after.size !== info.size ||
            after.mtimeMs !== info.mtimeMs ||
            after.ctimeMs !== info.ctimeMs ||
            atPath.ino !== info.ino ||
            atPath.dev !== info.dev ||
            atPath.size !== info.size ||
            atPath.mtimeMs !== info.mtimeMs ||
            atPath.ctimeMs !== info.ctimeMs ||
            (await realpath(path)) !== target
        )
            throw new Error("Reexport changed while reading; keep the file unchanged and retry.");
        return bytes.subarray(0, length);
    } catch (error) {
        if (!(error instanceof Error)) throw error;
        const reason = "code" in error ? `File read failed (${error.code}).` : error.message;
        throw new Error(`${name}: ${reason}`, { cause: error });
    } finally {
        await handle?.close();
    }
}
