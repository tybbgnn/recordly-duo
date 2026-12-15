export function isExportResourceFailure(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error ?? "");
	const code =
		typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
	return /\b(?:ENOSPC|EDQUOT|EACCES|EPERM|EROFS|EIO|EMFILE|ENFILE)\b|no space left on device|disk (?:is full|full|quota exceeded)|permission denied|operation not permitted|read-only file system|input\/output error|too many open files/i.test(
		`${code} ${message}`,
	);
}
