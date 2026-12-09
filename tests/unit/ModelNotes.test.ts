import { afterEach, describe, expect, it, vi } from "vitest";
import { reviewModelNotes } from "../../src/features/models/modelNotes";
import { captureWorkspace } from "../../src/features/workspaces/workspace";
import { memoryDirectory, memoryFile } from "./helpers/memoryStorage";

afterEach(() => vi.restoreAllMocks());

describe("read-only name-associated notes review", () => {
    it("finds underscore/literal-space and case aliases, distinguishes empty notes and warns about new-name ownership", async () => {
        const workspace = await captureWorkspace({
            kind: "directory",
            directory: memoryDirectory("SD", [
                {
                    kind: "directory",
                    directory: memoryDirectory("MODELS", [
                        { kind: "file", file: memoryFile("Old_Plane.TXT", []) },
                        { kind: "file", file: memoryFile("Old Plane.txt", ["old notes"]) },
                        { kind: "file", file: memoryFile("New_Plane.txt", ["other model"]) },
                        { kind: "file", file: memoryFile("unrelated.txt", ["unrelated"]) },
                    ]),
                },
                { kind: "file", file: memoryFile("Old_Plane.txt", ["not in MODELS"]) },
            ]),
        });
        const review = reviewModelNotes(workspace, "Old Plane", "New Plane");
        expect(review.originalPaths).toEqual(["MODELS/Old_Plane.txt", "MODELS/Old Plane.txt"]);
        expect(review.matches.map((entry) => [entry.path, entry.association, entry.capturedBytes])).toEqual([
            ["MODELS/Old_Plane.TXT", "original-name", 0],
            ["MODELS/Old Plane.txt", "original-name", 9],
            ["MODELS/New_Plane.txt", "new-name", 11],
        ]);
        expect(review.warnings.join(" ")).toContain("will not follow");
        expect(review.warnings.join(" ")).toContain("may belong to another model");
        expect(review.warnings.join(" ")).toContain("No associated file is copied");
        expect(workspace.entries.filter((entry) => entry.kind === "file")).toHaveLength(5);
        expect(Reflect.set(review.matches[0]!, "path", "changed")).toBe(false);
    });

    it("treats case-only aliases as shared candidates rather than a new independent notes file", async () => {
        const workspace = await captureWorkspace({
            kind: "directory",
            directory: memoryDirectory("SD", [
                {
                    kind: "directory",
                    directory: memoryDirectory("MODELS", [
                        { kind: "file", file: memoryFile("Trainer.txt", ["notes"]) },
                    ]),
                },
            ]),
        });
        const review = reviewModelNotes(workspace, "Trainer", "TRAINER");
        expect(review.matches).toMatchObject([{ association: "both" }]);
        expect(review.warnings.join(" ")).not.toContain("may belong to another model");
    });

    it("labels individually selected notes as location-unknown hints without rereading or exposing their contents", async () => {
        const workspace = await captureWorkspace({
            kind: "files",
            name: "Files",
            files: [memoryFile("Trainer.txt", ["<script>throw 'not executed'</script>"])],
        });
        const read = vi.spyOn(FileReader.prototype, "readAsArrayBuffer").mockImplementation(() => {
            throw new Error("Review must use metadata only");
        });
        const review = reviewModelNotes(workspace, "Trainer", "Changed");
        expect(review.coverage).toBe("selected-files");
        expect(review.matches).toMatchObject([{ path: "Trainer.txt", association: "original-name" }]);
        expect(review.warnings.join(" ")).toContain("basename hints only");
        expect(JSON.stringify(review)).not.toContain("<script>");
        expect(read).not.toHaveBeenCalled();
    });

    it("reports incomplete/uncaptured/directory paths and unknown empty-name defaults without claiming notes are absent", async () => {
        const workspace = await captureWorkspace({
            kind: "directory",
            directory: memoryDirectory("SD", [
                {
                    kind: "directory",
                    directory: memoryDirectory("MODELS", [
                        { kind: "directory", directory: memoryDirectory("Trainer.txt", []) },
                        {
                            kind: "file",
                            file: {
                                ...memoryFile("Changed.txt", []),
                                async getBlob() {
                                    throw new Error("Unreadable");
                                },
                            },
                        },
                    ]),
                },
            ]),
        });
        const review = reviewModelNotes(workspace, "Trainer", "Changed");
        expect(review.coverage).toBe("incomplete-directory");
        expect(review.matches.map((entry) => entry.capturedBytes)).toEqual([null, null]);
        expect(review.warnings.join(" ")).toContain("not confirmed readable notes");
        const empty = reviewModelNotes(workspace, "", "");
        expect(empty.originalPaths).toEqual(["MODELS/.txt"]);
        expect(empty.warnings.join(" ")).toContain("localized default/slot-based");
        expect(empty.warnings.join(" ")).toContain("does not prove that none exist");
    });
});
