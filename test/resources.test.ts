import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import {
	isSupportedImageMimeType,
	escapeLinkTitle,
	formatFileSize,
	resourceTypeLabel,
	formatResourceDetail,
	sanitizeResourceQuery,
	buildResourceLink,
	resourceLinkText,
	rankAndFormatResources,
	resourceSearchPatterns,
	ResourceRecord,
} from '../src/resources';

test('isSupportedImageMimeType matches Joplin image MIME types case-insensitively', () => {
	assert.equal(isSupportedImageMimeType('image/png'), true);
	assert.equal(isSupportedImageMimeType('  image/png  '), true);
	assert.equal(isSupportedImageMimeType('IMAGE/JPEG'), true);
	assert.equal(isSupportedImageMimeType('image/svg+xml'), true);
	assert.equal(isSupportedImageMimeType('image/webp'), true);
	assert.equal(isSupportedImageMimeType('image/avif'), true);
	assert.equal(isSupportedImageMimeType('application/pdf'), false);
	assert.equal(isSupportedImageMimeType('image/tiff'), false);
	assert.equal(isSupportedImageMimeType(''), false);
	assert.equal(isSupportedImageMimeType(undefined), false);
});

test('escapeLinkTitle escapes square brackets without altering other characters', () => {
	assert.equal(escapeLinkTitle('diagram [v2].png'), 'diagram \\[v2\\].png');
	assert.equal(escapeLinkTitle('plain-name.pdf'), 'plain-name.pdf');
});

test('formatFileSize formats bytes, KB, MB, GB and ignores negative/invalid values', () => {
	assert.equal(formatFileSize(-1), '');
	assert.equal(formatFileSize(undefined), '');
	assert.equal(formatFileSize(NaN), '');
	assert.equal(formatFileSize(0), '0 B');
	assert.equal(formatFileSize(512), '512 B');
	assert.equal(formatFileSize(1023), '1023 B');
	assert.equal(formatFileSize(1536), '1.5 KB');
	assert.equal(formatFileSize(Math.round(9.94 * 1024)), '9.9 KB');
	assert.equal(formatFileSize(Math.round(9.96 * 1024)), '10 KB');
	assert.equal(formatFileSize(240 * 1024), '240 KB');
	assert.equal(formatFileSize(Math.round(1023.4 * 1024)), '1023 KB');
	assert.equal(formatFileSize(Math.round(1023.6 * 1024)), '1.0 MB');
	assert.equal(formatFileSize(Math.round(1.2 * 1024 * 1024)), '1.2 MB');
	assert.equal(formatFileSize(15 * 1024 * 1024), '15 MB');
	assert.equal(formatFileSize(Math.round(1023.6 * 1024 * 1024)), '1.0 GB');
	assert.equal(formatFileSize(Math.round(2.5 * 1024 * 1024 * 1024)), '2.5 GB');
	assert.equal(formatFileSize(15 * 1024 * 1024 * 1024), '15 GB');
});

test('resourceTypeLabel prefers file_extension, falls back to MIME, then filename extension', () => {
	assert.equal(resourceTypeLabel({ file_extension: 'png', mime: 'image/png' }), 'PNG');
	assert.equal(resourceTypeLabel({ file_extension: '.pdf' }), 'PDF');
	assert.equal(resourceTypeLabel({ mime: 'image/jpeg' }), 'JPG');
	assert.equal(resourceTypeLabel({ mime: 'image/svg+xml' }), 'SVG');
	assert.equal(resourceTypeLabel({ mime: 'application/pdf' }), 'PDF');
	assert.equal(resourceTypeLabel({ mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), 'DOCX');
	assert.equal(resourceTypeLabel({ title: 'notes.tar.gz' }), 'GZ');
	assert.equal(resourceTypeLabel({ filename: 'archive.zip' }), 'ZIP');
	assert.equal(resourceTypeLabel({ title: 'no-extension' }), '');
});

test('formatResourceDetail combines type and size cleanly', () => {
	assert.equal(
		formatResourceDetail({ id: '1', file_extension: 'png', mime: 'image/png', size: 240 * 1024 }),
		'PNG · 240 KB',
	);
	assert.equal(
		formatResourceDetail({ id: '2', file_extension: 'pdf', size: -1 }),
		'PDF',
	);
	assert.equal(
		formatResourceDetail({ id: '3', size: 1024 }),
		'1.0 KB',
	);
	assert.equal(
		formatResourceDetail({ id: '4' }),
		'',
	);
});

test('sanitizeResourceQuery strips wildcards and normalizes whitespace', () => {
	assert.equal(sanitizeResourceQuery('  foo*bar  '), 'foo bar');
	assert.equal(sanitizeResourceQuery('***'), '');
	assert.equal(sanitizeResourceQuery('report_2026'), 'report_2026');
});

test('buildResourceLink emits image embed for images and standard link for other files', () => {
	assert.equal(
		buildResourceLink({ id: 'abc123', linkText: 'chart.png', isImage: true }),
		'![chart.png](:/abc123)',
	);
	assert.equal(
		buildResourceLink({ id: 'def456', linkText: 'spec \\[v1\\].pdf', isImage: false }),
		'[spec \\[v1\\].pdf](:/def456)',
	);
});

test('rankAndFormatResources ranks exact > prefix > contains > recency and filters non-matches', () => {
	const items: ResourceRecord[] = [
		{ id: 'r1', title: 'old-logo.png', mime: 'image/png', file_extension: 'png', size: 1024, updated_time: 500 },
		{ id: 'r2', title: 'logo-dark.png', mime: 'image/png', file_extension: 'png', size: 2048, updated_time: 100 },
		{ id: 'r3', title: 'logo', mime: 'image/svg+xml', size: 512, updated_time: 50 },
		{ id: 'r4', title: 'logo-light.png', mime: 'image/png', file_extension: 'png', size: 2048, updated_time: 300 },
		// Simulates a SQLite LIKE wildcard false positive (e.g. "_" matching any char).
		{ id: 'r5', title: 'unrelated.pdf', mime: 'application/pdf', size: 4096, updated_time: 900 },
	];

	const ranked = rankAndFormatResources(items, 'logo', 10);
	assert.deepEqual(ranked.map(r => r.id), ['r3', 'r4', 'r2', 'r1']);
	assert.equal(ranked[0].isImage, true);
	assert.equal(ranked[0].detail, 'SVG · 512 B');
});

test('rankAndFormatResources with empty query sorts by recency and labels untitled resources "(Untitled)" with fallback link text', () => {
	const items: ResourceRecord[] = [
		{ id: 'r1', title: '', filename: 'fallback.pdf', mime: 'application/pdf', size: 2048, updated_time: 100 },
		{ id: 'r2', title: '  ', mime: 'image/png', size: 1024, updated_time: 300 },
		{ id: 'r3', title: 'named [1].png', mime: 'image/png', size: 512, updated_time: 200 },
	];

	const ranked = rankAndFormatResources(items, '', 2);
	assert.deepEqual(ranked.map(r => r.id), ['r2', 'r3']);
	assert.equal(ranked[0].label, '(Untitled)');
	// No title or filename: the image's alt text falls back to the id.
	assert.equal(ranked[0].linkText, 'r2');
	assert.equal(buildResourceLink(ranked[0]), '![r2](:/r2)');
	assert.equal(ranked[1].label, 'named [1].png');
	assert.equal(ranked[1].linkText, 'named \\[1\\].png');

	// The label stays "(Untitled)" even when a filename exists (matching behavior of joplin's note attachments screen).
	// Inserted link text falls back to the filename so it is not an empty "[](:/id)".
	const all = rankAndFormatResources(items, '', 10);
	assert.equal(all[2].label, '(Untitled)');
	assert.equal(all[2].linkText, 'fallback.pdf');
	assert.equal(all[2].isImage, false);
	assert.equal(buildResourceLink(all[2]), '[fallback.pdf](:/r1)');
});

test('resourceLinkText falls back to filename then id', () => {
	assert.equal(resourceLinkText({ id: 'r1', title: ' Spec [v1] ', filename: 'x.pdf' }), 'Spec \\[v1\\]');
	assert.equal(resourceLinkText({ id: 'r1', title: '', filename: ' a[1].pdf ' }), 'a\\[1\\].pdf');
	assert.equal(resourceLinkText({ id: 'r1', title: '  ', filename: '' }), 'r1');
	assert.equal(resourceLinkText({ id: 'r1' }), 'r1');
	assert.equal(resourceLinkText({ id: 'r1', title: '', filename: 'pic.png' }), 'pic.png');
});

test('rankAndFormatResources matches the title only, not the filename or the "(Untitled)" label', () => {
	const items: ResourceRecord[] = [
		{ id: 'r1', title: '', filename: 'report.pdf', updated_time: 100 },
		{ id: 'r2', title: 'report-final.pdf', filename: 'x.pdf', updated_time: 50 },
	];
	assert.deepEqual(rankAndFormatResources(items, 'report', 10).map(r => r.id), ['r2']);
	assert.deepEqual(rankAndFormatResources(items, 'untitled', 10), []);
});

test('rankAndFormatResources drops resources that are still encrypted', () => {
	const items: ResourceRecord[] = [
		{ id: 'r1', title: '', mime: '', encryption_applied: 1, updated_time: 300 },
		{ id: 'r2', title: 'logo.png', mime: 'image/png', encryption_applied: 0, updated_time: 200 },
		{ id: 'r3', title: 'logo-old.png', mime: 'image/png', updated_time: 100 },
		{ id: 'r4', title: 'logo-enc.png', mime: 'image/png', encryption_applied: 1, updated_time: 400 },
	];
	assert.deepEqual(rankAndFormatResources(items, '', 10).map(r => r.id), ['r2', 'r3']);
	assert.deepEqual(rankAndFormatResources(items, 'logo', 10).map(r => r.id), ['r2', 'r3']);
});

test('rankAndFormatResources matches multi-word queries in any order, below whole-phrase matches', () => {
	const items: ResourceRecord[] = [
		{ id: 'r1', title: 'unable to modify internet explorer settings.png', updated_time: 100 },
		{ id: 'r2', title: 'modify settings when unable.png', updated_time: 300 },
		{ id: 'r3', title: 'old unable mod notes.pdf', updated_time: 50 },
		{ id: 'r4', title: 'unable mod.txt', updated_time: 10 },
		{ id: 'r5', title: 'unable to open.png', updated_time: 900 },
	];
	// Prefix (r4) > contains the phrase (r3) > all words, newest first (r2, r1).
	assert.deepEqual(rankAndFormatResources(items, 'unable mod', 10).map(r => r.id), ['r4', 'r3', 'r2', 'r1']);
	assert.deepEqual(rankAndFormatResources(items, 'mod  UNABLE', 10).map(r => r.id), ['r2', 'r1', 'r3', 'r4']);
	assert.deepEqual(rankAndFormatResources(items, 'unable xyz', 10), []);
});

test('resourceSearchPatterns covers prefix, ordered and any-order matches', () => {
	assert.deepEqual(resourceSearchPatterns(''), []);
	assert.deepEqual(resourceSearchPatterns('Logo'), ['Logo*', '*Logo*']);
	assert.deepEqual(resourceSearchPatterns('unable mod'), ['unable*mod*', '*unable*mod*', '*unable*']);
	assert.deepEqual(resourceSearchPatterns('mod unable'), ['mod*unable*', '*mod*unable*', '*unable*']);
	assert.deepEqual(resourceSearchPatterns('ab cd'), ['ab*cd*', '*ab*cd*', '*ab*']);
});

test('resourceSearchPatterns skips broad "contains" patterns for one-character queries and words', () => {
	// A single character only gets the prefix pattern.
	assert.deepEqual(resourceSearchPatterns('a'), ['a*']);
	assert.deepEqual(resourceSearchPatterns('Ü'), ['Ü*']);
	// Two characters is enough for the contains pattern.
	assert.deepEqual(resourceSearchPatterns('ab'), ['ab*', '*ab*']);
	// The ordered pattern counts all words together, but no word is long enough
	// for its own "*w*" scan.
	assert.deepEqual(resourceSearchPatterns('a b'), ['a*b*', '*a*b*']);
	assert.deepEqual(resourceSearchPatterns('a b a'), ['a*b*', '*a*b*']);
	// A longer word still gets the any-order pattern.
	assert.deepEqual(resourceSearchPatterns('a bc'), ['a*bc*', '*a*bc*', '*bc*']);
});

test('resourceSearchPatterns keeps the typed case so non-ASCII titles still match SQLite LIKE', () => {
	assert.deepEqual(resourceSearchPatterns('Über'), ['Über*', '*Über*']);
	// Duplicates are removed case-insensitively, keeping the first spelling.
	assert.deepEqual(resourceSearchPatterns('Über plan über'), ['Über*plan*', '*Über*plan*', '*Über*']);
});
