export const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
export const MAX_PDF_IMPORT_BYTES = 100 * 1024 * 1024;
/** A single large PDF plus a bounded allowance for multipart metadata. */
export const MAX_IMPORT_BODY_BYTES = MAX_PDF_IMPORT_BYTES + 1024 * 1024;

export function notesImportFileLimit(filename: string): number {
	return /\.pdf$/i.test(filename) ? MAX_PDF_IMPORT_BYTES : MAX_IMPORT_BYTES;
}

export function notesImportSizeError(limit: number): string {
	return limit === MAX_PDF_IMPORT_BYTES ? "Too big. Max 100 MiB." : "Too big. Max 25 MB.";
}

/** The file types "Extract files" takes; the client check, server check and picker `accept` all derive from this list. */
const IMPORT_EXTENSION_NAMES = ["txt", "md", "markdown", "rst", "org", "adoc", "tex", "pdf"];
export const IMPORT_EXTENSIONS = new RegExp(`\\.(?:${IMPORT_EXTENSION_NAMES.join("|")})$`, "i");
export const IMPORT_ACCEPT = IMPORT_EXTENSION_NAMES.map((name) => `.${name}`).join(",");
export const UNSUPPORTED_TYPE_MESSAGE = "This file type isn't supported. Use text, Markdown, or PDF.";

/** Contributor's relative-path contract: identity only, never a disk path.
 * Chromium may serialize the basename or the full webkitRelativePath. */
export function validNotesPath(path: string, filename: string): boolean {
	const parts = path.split("/");
	return path.length > 0 && path.length <= 1024 && !/[\\:\x00-\x1f\x7f]/.test(path)
		&& parts.every((part) => part.length > 0 && part !== "." && part !== "..")
		&& (parts.at(-1) === filename || path === filename);
}
