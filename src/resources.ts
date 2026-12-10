// resources.ts
//
// Pure helpers for Joplin resource (attachment) search, ranking, detail
// formatting, and Markdown link/embed generation.

export interface ResourceRecord {
	id: string;
	title?: string;
	filename?: string;
	mime?: string;
	file_extension?: string;
	size?: number;
	updated_time?: number;
	encryption_applied?: number;
}

export interface ResourceSuggestion {
	id: string;
	label: string;
	linkText: string;
	detail: string;
	isImage: boolean;
}

// Matches Joplin's Resource.isSupportedImageMimeType (packages/lib/models/utils/resourceUtils.ts).
const IMAGE_MIME_TYPES = new Set([
	'image/jpg',
	'image/jpeg',
	'image/png',
	'image/gif',
	'image/svg+xml',
	'image/webp',
	'image/avif',
	'image/bmp',
]);

const MIME_TYPE_LABELS: { [mime: string]: string } = {
	'image/jpeg': 'JPG',
	'image/jpg': 'JPG',
	'image/svg+xml': 'SVG',
	'text/plain': 'TXT',
	'text/markdown': 'MD',
	'application/x-zip-compressed': 'ZIP',
	'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'DOCX',
	'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'XLSX',
	'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'PPTX',
};

export function isSupportedImageMimeType(mime?: string): boolean {
	if (!mime) return false;
	return IMAGE_MIME_TYPES.has(mime.trim().toLowerCase());
}

// Matches Joplin's markdownUtils.escapeTitleText so "[" and "]" in resource
// titles do not break the generated Markdown link.
export function escapeLinkTitle(text: string): string {
	return String(text || '').replace(/(\[|\])/g, '\\$1');
}

const SIZE_UNITS = ['B', 'KB', 'MB', 'GB'];

export function formatFileSize(bytes?: number): string {
	if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '';
	let value = bytes;
	let unit = 0;
	while (unit < SIZE_UNITS.length - 1 && Math.round(value) >= 1024) {
		value /= 1024;
		unit++;
	}
	if (unit === 0) return `${Math.round(value)} B`;
	const rounded = Math.round(value * 10) / 10;
	return `${rounded < 10 ? rounded.toFixed(1) : Math.round(value)} ${SIZE_UNITS[unit]}`;
}

function extensionFromName(name?: string): string {
	if (!name) return '';
	const trimmed = name.trim();
	const dot = trimmed.lastIndexOf('.');
	if (dot <= 0 || dot === trimmed.length - 1) return '';
	const ext = trimmed.slice(dot + 1);
	return /^[a-z0-9]{1,6}$/i.test(ext) ? ext.toUpperCase() : '';
}

export function resourceTypeLabel(resource: Pick<ResourceRecord, 'file_extension' | 'mime' | 'title' | 'filename'>): string {
	const rawExt = (resource.file_extension || '').trim().replace(/^\.+/, '');
	if (rawExt && /^[a-z0-9]{1,8}$/i.test(rawExt)) {
		return rawExt.toUpperCase();
	}

	const mime = (resource.mime || '').trim().toLowerCase();
	if (mime) {
		if (MIME_TYPE_LABELS[mime]) return MIME_TYPE_LABELS[mime];
		const slash = mime.indexOf('/');
		if (slash >= 0) {
			const subtype = mime.slice(slash + 1).split('+')[0];
			if (/^[a-z0-9-]{1,8}$/.test(subtype)) {
				return subtype.toUpperCase();
			}
		}
	}

	return extensionFromName(resource.title) || extensionFromName(resource.filename);
}

export function formatResourceDetail(resource: ResourceRecord): string {
	const parts = [
		resourceTypeLabel(resource),
		formatFileSize(resource.size),
	].filter(Boolean);
	return parts.join(' · ');
}

export function sanitizeResourceQuery(raw: string): string {
	return (raw || '')
		.replace(/\*/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

export const UNTITLED_LABEL = '(Untitled)';

// Like Joplin's Note attachments screen: the title, or "(Untitled)" when it is
// empty. No filename fallback, because search only matches the title.
export function resourceDisplayLabel(resource: Pick<ResourceRecord, 'title'>): string {
	return (resource.title || '').trim() || UNTITLED_LABEL;
}

// The text inserted between the brackets: the title, falling back to the
// filename, then the id, so an untitled attachment does not insert an empty
// "[](:/id)" link or "![](:/id)" alt text. Only the inserted text falls back;
// the label and the search stay on the title.
export function resourceLinkText(resource: Pick<ResourceRecord, 'id' | 'title' | 'filename'>): string {
	const text = (resource.title || '').trim() || (resource.filename || '').trim() || resource.id;
	return escapeLinkTitle(text);
}

export function buildResourceLink(resource: Pick<ResourceSuggestion, 'id' | 'linkText' | 'isImage'>): string {
	return `${resource.isImage ? '!' : ''}[${resource.linkText}](:/${resource.id})`;
}

// The query split into lowercase words, duplicates removed. A multi-word query
// matches a title that contains every word, in any order, like Joplin's note
// search; each word matches anywhere, so "unable mod" finds "Unable to modify".
export function resourceSearchWords(clean: string): string[] {
	return [...new Set(clean.toLowerCase().split(' ').filter(Boolean))];
}

// The "title LIKE" patterns sent to Joplin's search route ("*" becomes "%").
// Each request returns at most the newest 100 matches, so the narrower patterns
// make sure the best-ranked titles are fetched even when many newer titles
// match loosely:
//   - "w1*w2*"  : starts with the first word, the rest in order (exact/prefix).
//   - "*w1*w2*" : all words in typed order.
//   - "*long*"  : the longest word alone, so the words can come in any order;
//                 the rest are checked locally by rankAndFormatResources.
// For a single word the last two are the same pattern and are deduplicated.
// Joplin's route loads every LIKE match into memory before applying the limit,
// so a one-letter "contains" pattern loads nearly the whole resources table.
// The "contains" patterns therefore need at least MIN_CONTAINS_LENGTH characters
// (the ordered one counts all words together, the longest-word one counts that
// word alone); shorter queries get prefix matches only.
// The words keep the case they were typed in: SQLite's LIKE folds case for
// ASCII only, so lowercasing "Über" to "über" would stop it matching "Über.png".
const MIN_CONTAINS_LENGTH = 2;

export function resourceSearchPatterns(clean: string): string[] {
	const seen = new Set<string>();
	const words = clean.split(' ').filter(word => {
		const key = word.toLowerCase();
		if (!word || seen.has(key)) return false;
		seen.add(key);
		return true;
	});
	if (!words.length) return [];
	const longest = words.reduce((a, b) => (b.length > a.length ? b : a));
	const joined = words.join('*');
	const patterns = [`${joined}*`];
	if (words.join('').length >= MIN_CONTAINS_LENGTH) patterns.push(`*${joined}*`);
	if (longest.length >= MIN_CONTAINS_LENGTH) patterns.push(`*${longest}*`);
	return [...new Set(patterns)];
}

const NO_MATCH = 4;

// 0 exact, 1 prefix, 2 contains the whole query as typed, 3 contains every
// word in any order, NO_MATCH otherwise.
function matchTier(text: string, needle: string, words: string[]): number {
	if (needle === '') return 0;
	const t = text.toLowerCase();
	if (t === needle) return 0;
	if (t.startsWith(needle)) return 1;
	if (t.includes(needle)) return 2;
	if (words.length > 1 && words.every(word => t.includes(word))) return 3;
	return NO_MATCH;
}

export function rankAndFormatResources(
	resources: ResourceRecord[],
	rawQuery: string,
	limit: number,
): ResourceSuggestion[] {
	const needle = sanitizeResourceQuery(rawQuery).toLowerCase();
	const words = resourceSearchWords(needle);
	const ranked = resources
		// Not yet decrypted (E2EE): the title and MIME are not readable yet, so
		// the row would show as "(Untitled)" and an image would insert as a plain
		// link. It becomes searchable once the sync decrypts it.
		.filter(resource => resource.encryption_applied !== 1)
		.map((resource, index) => {
			const title = (resource.title || '').trim();
			// Ranks on the title only, the same field Joplin's search matched.
			const tier = matchTier(title, needle, words);
			return { resource, tier, index };
		})
		.filter(entry => entry.tier < NO_MATCH)
		.sort((a, b) =>
			a.tier - b.tier
			|| (b.resource.updated_time || 0) - (a.resource.updated_time || 0)
			|| a.index - b.index)
		.slice(0, limit);

	return ranked.map(({ resource }) => {
		const isImage = isSupportedImageMimeType(resource.mime);
		return {
			id: resource.id,
			label: resourceDisplayLabel(resource),
			linkText: resourceLinkText(resource),
			detail: formatResourceDetail(resource),
			isImage,
		};
	});
}
