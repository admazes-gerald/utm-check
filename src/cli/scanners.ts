export interface ScannedUrl {
  url: string;
  location: string;
  label?: string;
}

export interface CsvScanResult {
  columnName: string;
  columnIndex: number;
  headers: string[];
  items: ScannedUrl[];
}

const KNOWN_URL_COLUMNS: readonly string[] = [
  'url',
  'urls',
  'final_url',
  'campaign_url',
  'destination_url',
  'landing_page',
  'landing_url',
  'target_url',
  'utm_url',
  'link',
  'links',
  'href',
  'destination',
  'website',
];

const KNOWN_LABEL_COLUMNS: readonly string[] = [
  'name',
  'campaign',
  'campaign_name',
  'title',
  'label',
  'channel',
  'description',
];

/**
 * Decodes common HTML entities found in `href` attributes (especially `&amp;`).
 */
export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&#38;/g, '&')
    .replace(/&#x26;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/gi, "'");
}

/**
 * RFC-4180 compliant CSV parser supporting quoted fields, escaped `""`,
 * embedded newlines, CRLF/LF endings, and UTF-8 BOM.
 */
export function parseCsv(content: string): string[][] {
  const cleaned = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i]!;
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field === '') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  // Drop completely empty trailing lines.
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

function looksLikeHttpUrl(value: string): boolean {
  const trimmed = value.trim();
  return /^https?:\/\//i.test(trimmed);
}

/**
 * Extracts campaign URLs from CSV content, auto-detecting the URL column
 * or using an explicitly specified `--column` header name.
 */
export function extractUrlsFromCsv(content: string, preferredColumn?: string): CsvScanResult {
  const rows = parseCsv(content);
  if (rows.length === 0) {
    return { columnName: preferredColumn ?? 'url', columnIndex: 0, headers: [], items: [] };
  }

  const firstRow = rows[0]!;
  // Detect headerless CSV where the first row already contains HTTP(S) URLs.
  const firstRowHasUrl = firstRow.some((cell) => looksLikeHttpUrl(cell));

  if (firstRowHasUrl && !preferredColumn) {
    const colIdx = firstRow.findIndex((cell) => looksLikeHttpUrl(cell));
    const items: ScannedUrl[] = [];
    for (let r = 0; r < rows.length; r++) {
      const value = (rows[r]?.[colIdx] ?? '').trim();
      if (!value) continue;
      items.push({ url: value, location: `row ${r + 1}` });
    }
    return {
      columnName: `column_${colIdx + 1}`,
      columnIndex: colIdx,
      headers: [],
      items,
    };
  }

  const headers = firstRow.map((h) => h.trim());
  const normalizedHeaders = headers.map((h) => h.toLowerCase());
  const dataRows = rows.slice(1);

  let columnIndex = -1;

  if (preferredColumn) {
    const target = preferredColumn.trim().toLowerCase();
    columnIndex = normalizedHeaders.indexOf(target);
    if (columnIndex === -1) {
      throw new Error(
        `Column "${preferredColumn}" not found in CSV. Available columns: ${headers.join(', ')}`,
      );
    }
  } else {
    // 1. Match known URL column names in priority order.
    for (const candidate of KNOWN_URL_COLUMNS) {
      const idx = normalizedHeaders.indexOf(candidate);
      if (idx !== -1) {
        columnIndex = idx;
        break;
      }
    }

    // 2. Fallback: match header containing "url" or "link".
    if (columnIndex === -1) {
      columnIndex = normalizedHeaders.findIndex((h) => h.includes('url') || h.includes('link'));
    }

    // 3. Fallback: pick column with the most http(s) values in data rows.
    if (columnIndex === -1 && dataRows.length > 0) {
      let bestIdx = -1;
      let bestCount = 0;
      for (let c = 0; c < headers.length; c++) {
        let count = 0;
        for (const r of dataRows) {
          if (looksLikeHttpUrl(r[c] ?? '')) count++;
        }
        if (count > bestCount) {
          bestCount = count;
          bestIdx = c;
        }
      }
      columnIndex = bestIdx;
    }

    if (columnIndex === -1) {
      throw new Error(
        `Could not auto-detect a URL column in CSV (headers: ${headers.join(', ')}). Specify one with --column <name>.`,
      );
    }
  }

  const labelColumnIndex = normalizedHeaders.findIndex(
    (h, idx) => idx !== columnIndex && KNOWN_LABEL_COLUMNS.includes(h),
  );

  const items: ScannedUrl[] = [];
  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i]!;
    const rawUrl = (row[columnIndex] ?? '').trim();
    if (!rawUrl) continue;
    const label = labelColumnIndex !== -1 ? (row[labelColumnIndex] ?? '').trim() : undefined;
    items.push({
      url: rawUrl,
      location: `row ${i + 2}`,
      ...(label ? { label } : {}),
    });
  }

  return {
    columnName: headers[columnIndex] ?? `column_${columnIndex + 1}`,
    columnIndex,
    headers,
    items,
  };
}

function isSkippableHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('#')) return true;
  if (/^(mailto|tel|sms|javascript|data|blob):/i.test(trimmed)) return true;
  // Skip relative paths and template placeholders like {{unsubscribe_url}}.
  if (trimmed.startsWith('/') || trimmed.startsWith('./') || trimmed.startsWith('../')) return true;
  if (/^(\{\{.*\}\}|\{%.*%\}|\$\{.*\}|%\w+%)$/.test(trimmed)) return true;
  return false;
}

function lineNumberAt(content: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < content.length; i++) {
    if (content.charCodeAt(i) === 10) line++;
  }
  return line;
}

/**
 * Extracts `http(s)` links from `<a href="...">` and `<area href="...">` elements in HTML,
 * decoding HTML entities (e.g. `&amp;` -> `&`) and preserving 1-based line numbers.
 */
export function extractUrlsFromHtml(content: string): ScannedUrl[] {
  const items: ScannedUrl[] = [];
  // Matches `<a ... href="..." ...>` or `<area ... href='...' ...>` across lines.
  const tagRegex =
    /<(?:a|area)\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))[^>]*>/gi;

  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(content)) !== null) {
    const rawHref = match[1] ?? match[2] ?? match[3] ?? '';
    const decoded = decodeHtmlEntities(rawHref).trim();
    if (isSkippableHref(decoded)) {
      continue;
    }
    const line = lineNumberAt(content, match.index);
    items.push({
      url: decoded,
      location: `line ${line}`,
    });
  }

  return items;
}

/**
 * Extracts links from Markdown content (inline `[text](url)`, reference `[id]: url`,
 * autolinks `<https://...>`, and bare `https://...` URLs), ignoring Markdown images.
 */
export function extractUrlsFromMarkdown(content: string): ScannedUrl[] {
  const items: ScannedUrl[] = [];
  const seen = new Set<string>();
  const lines = content.split(/\r?\n/);

  const add = (rawUrl: string, lineNumber: number): void => {
    const cleaned = decodeHtmlEntities(rawUrl).trim();
    if (isSkippableHref(cleaned)) return;
    if (!/^https?:\/\//i.test(cleaned)) return;
    const key = `${lineNumber}\0${cleaned}`;
    if (seen.has(key)) return;
    seen.add(key);
    items.push({ url: cleaned, location: `line ${lineNumber}` });
  };

  let inCodeFence = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const lineNum = i + 1;

    if (/^\s*```/.test(line)) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) {
      continue;
    }

    // Strip inline code spans so example code snippets aren't double-parsed unless desired,
    // wait: keep track of ranges consumed by structured link syntax.
    const consumedRanges: Array<[number, number]> = [];

    // 1. Markdown inline links: [text](url "optional title") — skip images ![alt](url).
    const inlineRegex = /(!?)\[[^\]]*\]\(\s*<?([^\s)>]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;
    let m: RegExpExecArray | null;
    while ((m = inlineRegex.exec(line)) !== null) {
      consumedRanges.push([m.index, m.index + m[0].length]);
      if (m[1] === '!') continue; // skip images
      add(m[2] ?? '', lineNum);
    }

    // 2. Reference link definitions: [id]: https://...
    const refMatch = /^\s*\[[^\]]+\]:\s*<?([^\s>]+)>?/.exec(line);
    if (refMatch) {
      consumedRanges.push([refMatch.index, refMatch.index + refMatch[0].length]);
      add(refMatch[1] ?? '', lineNum);
    }

    // 3. Autolinks: <https://...>
    const autoRegex = /<(https?:\/\/[^\s>]+)>/gi;
    while ((m = autoRegex.exec(line)) !== null) {
      consumedRanges.push([m.index, m.index + m[0].length]);
      add(m[1] ?? '', lineNum);
    }

    // 4. Bare URLs outside previously consumed link tokens.
    const bareRegex = /https?:\/\/[^\s<>"'`]+/gi;
    while ((m = bareRegex.exec(line)) !== null) {
      const start = m.index;
      const inConsumed = consumedRanges.some(([s, e]) => start >= s && start < e);
      if (inConsumed) continue;
      // Strip trailing sentence punctuation cleanly.
      const url = m[0].replace(/[.,;:!?)]+$/, '');
      add(url, lineNum);
    }
  }

  return items;
}

/**
 * Extracts URLs from a plain text file (one URL per line, ignoring empty lines and `#` comments).
 */
export function extractUrlsFromText(content: string): ScannedUrl[] {
  const items: ScannedUrl[] = [];
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i]!.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    items.push({ url: trimmed, location: `line ${i + 1}` });
  }

  return items;
}
