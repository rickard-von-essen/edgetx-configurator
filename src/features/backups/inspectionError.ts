export class BackupInspectionError extends Error {
    constructor(
        readonly kind: "invalid" | "unsupported" | "not-backup" | "limit",
        message: string,
    ) {
        super(message);
        this.name = "BackupInspectionError";
    }
}
