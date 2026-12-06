import { useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  DEFAULT_REQUIRED_PARAMS,
  lintUrl,
  type GA4Channel,
  type LintIssue,
  type LintResult,
  type UtmConfig,
} from '../../src/core';
import { extractUrlsFromCsv, parseCsv } from '../../src/cli/scanners';

type ActiveTab = 'single' | 'bulk';
type BulkFilter = 'all' | 'errors' | 'warnings' | 'unassigned' | 'passed';

interface ExamplePreset {
  id: string;
  label: string;
  url: string;
}

interface BulkRow {
  id: number;
  location: string;
  label?: string;
  result: LintResult;
}

const EXAMPLE_PRESETS: readonly ExamplePreset[] = [
  {
    id: 'valid-paid-search',
    label: 'Valid Paid Search',
    url: 'https://example.com/pricing?utm_source=google&utm_medium=cpc&utm_campaign=spring_brand_2026',
  },
  {
    id: 'unassigned-trap',
    label: 'GA4 Unassigned Trap',
    url: 'https://example.com/blog?utm_source=klaviyo&utm_medium=newsletter&utm_campaign=Spring%20Digest',
  },
  {
    id: 'broken-hash',
    label: 'Broken Hash Order',
    url: 'https://example.com/landing#pricing?utm_source=google&utm_medium=cpc&utm_campaign=spring_launch',
  },
  {
    id: 'meta-double-encoded',
    label: 'Meta Trap + Double Encoding',
    url: 'https://example.com/demo?utm_source=meta&utm_medium=fb_ad&utm_campaign=Q2%2520Promo&utm_term=',
  },
];

const SAMPLE_CSV = `campaign_name,channel_intent,destination_url
Spring Brand Search,Paid Search,https://example.com/pricing?utm_source=google&utm_medium=cpc&utm_campaign=spring_brand_2026
Meta Retargeting,Paid Social,https://example.com/demo?utm_source=facebook&utm_medium=paid_social&utm_campaign=q2_retargeting
Newsletter Trap,Email,https://example.com/blog/ga4?utm_source=klaviyo&utm_medium=newsletter&utm_campaign=weekly_digest
Broken Hash Order,Paid Search,https://example.com/landing#pricing?utm_source=google&utm_medium=cpc&utm_campaign=spring_launch
Case & Spaces Issue,Paid Social,https://example.com/signup?utm_source=LinkedIn&utm_medium=Paid_Social&utm_campaign=Spring%20Promo
Duplicate Question Mark,Paid Video,https://example.com/watch?ref=promo?utm_source=youtube&utm_medium=cpv&utm_campaign=product_tour
Missing Campaign,Affiliates,https://example.com/deals?utm_source=impact&utm_medium=affiliate
Organic Social Spaces,Organic Social,https://example.com/community?utm_source=partner_blog&utm_medium=social%20media&utm_campaign=launch_post`;

function parseCsvList(raw: string): string[] | undefined {
  const items = raw
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
  return items.length > 0 ? items : undefined;
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function getChannelTone(channel: GA4Channel | null): {
  bg: string;
  border: string;
  text: string;
  dot: string;
} {
  if (!channel) {
    return {
      bg: 'bg-[#fff1f2]',
      border: 'border-[#fecdd3]',
      text: 'text-[#be123c]',
      dot: 'bg-[#be123c]',
    };
  }
  if (channel === 'Unassigned') {
    return {
      bg: 'bg-[#fffbeb]',
      border: 'border-[#fde68a]',
      text: 'text-[#b45309]',
      dot: 'bg-[#d97706]',
    };
  }
  if (channel === 'Direct') {
    return {
      bg: 'bg-[#eff6ff]',
      border: 'border-[#bfdbfe]',
      text: 'text-[#1d4ed8]',
      dot: 'bg-[#2563eb]',
    };
  }
  return {
    bg: 'bg-[#ecfdf5]',
    border: 'border-[#a7f3d0]',
    text: 'text-[#047857]',
    dot: 'bg-[#059669]',
  };
}

function IssueRow({ issue }: { issue: LintIssue }) {
  const isError = issue.severity === 'error';
  return (
    <li className="flex flex-col gap-1.5 rounded-lg border border-[#e4e1d8] bg-white px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${
            isError
              ? 'bg-[#fff1f2] text-[#be123c] ring-1 ring-inset ring-[#fecdd3]'
              : 'bg-[#fffbeb] text-[#b45309] ring-1 ring-inset ring-[#fde68a]'
          }`}
        >
          {isError ? 'Error' : 'Warning'}
        </span>
        <code className="mono-code text-xs font-semibold text-[#141517]">{issue.code}</code>
        {issue.param && (
          <span className="mono-code rounded bg-[#f2f0eb] px-1.5 py-0.5 text-[11px] text-[#525660]">
            {issue.param}
          </span>
        )}
      </div>
      <p className="text-sm leading-relaxed text-[#2c2f36]">{issue.message}</p>
      {issue.suggestion && (
        <p className="text-xs leading-relaxed text-[#047857]">
          <span className="font-semibold">Fix:</span> {issue.suggestion}
        </p>
      )}
    </li>
  );
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('single');

  // Single URL state
  const [urlInput, setUrlInput] = useState<string>(EXAMPLE_PRESETS[1]!.url);
  const [copiedFixed, setCopiedFixed] = useState(false);

  // Governance config drawer state
  const [showConfig, setShowConfig] = useState(false);
  const [ownDomainsText, setOwnDomainsText] = useState('');
  const [allowedSourcesText, setAllowedSourcesText] = useState('');
  const [allowedMediumsText, setAllowedMediumsText] = useState('');
  const [whitespaceSep, setWhitespaceSep] = useState<'_' | '-'>('_');

  // Bulk CSV state
  const [csvFileName, setCsvFileName] = useState<string>('');
  const [csvRawContent, setCsvRawContent] = useState<string>('');
  const [csvColumnOverride, setCsvColumnOverride] = useState<string>('');
  const [csvError, setCsvError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [bulkFilter, setBulkFilter] = useState<BulkFilter>('all');
  const [bulkSearch, setBulkSearch] = useState('');
  const [expandedRowId, setExpandedRowId] = useState<number | null>(null);
  const [copiedRowId, setCopiedRowId] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const config = useMemo<UtmConfig>(() => {
    const ownDomains = parseCsvList(ownDomainsText);
    const allowedSources = parseCsvList(allowedSourcesText);
    const allowedMediums = parseCsvList(allowedMediumsText);
    return {
      ...(ownDomains ? { ownDomains } : {}),
      ...(allowedSources ? { allowedSources } : {}),
      ...(allowedMediums ? { allowedMediums } : {}),
      whitespaceReplacement: whitespaceSep,
    };
  }, [ownDomainsText, allowedSourcesText, allowedMediumsText, whitespaceSep]);

  const activeConfigCount = useMemo(() => {
    let count = 0;
    if (config.ownDomains?.length) count++;
    if (config.allowedSources?.length) count++;
    if (config.allowedMediums?.length) count++;
    if (whitespaceSep === '-') count++;
    return count;
  }, [config, whitespaceSep]);

  // Single URL live lint result
  const singleResult = useMemo<LintResult | null>(() => {
    if (!urlInput.trim()) return null;
    return lintUrl(urlInput, config);
  }, [urlInput, config]);

  // Bulk CSV parsed headers & evaluated rows
  const bulkParsed = useMemo(() => {
    if (!csvRawContent) {
      return { headers: [] as string[], columnName: '', rows: [] as BulkRow[], error: null as string | null };
    }
    try {
      const parsedTable = parseCsv(csvRawContent);
      const firstRow = parsedTable[0] ?? [];
      const firstRowIsUrls = firstRow.some((c) => /^https?:\/\//i.test(c.trim()));
      const headers = firstRowIsUrls ? [] : firstRow.map((h) => h.trim()).filter(Boolean);

      const scan = extractUrlsFromCsv(csvRawContent, csvColumnOverride || undefined);
      const rows: BulkRow[] = scan.items.map((item, idx) => ({
        id: idx,
        location: item.location,
        ...(item.label ? { label: item.label } : {}),
        result: lintUrl(item.url, config),
      }));

      return { headers, columnName: scan.columnName, rows, error: null };
    } catch (err) {
      return {
        headers: [],
        columnName: '',
        rows: [],
        error: err instanceof Error ? err.message : 'Failed to parse CSV file.',
      };
    }
  }, [csvRawContent, csvColumnOverride, config]);

  const bulkStats = useMemo(() => {
    let passed = 0;
    let warnings = 0;
    let errors = 0;
    let unassigned = 0;

    for (const row of bulkParsed.rows) {
      if (row.result.errorCount > 0) {
        errors++;
      } else if (row.result.warningCount > 0) {
        warnings++;
      } else {
        passed++;
      }
      if (row.result.ga4?.channel === 'Unassigned') {
        unassigned++;
      }
    }

    return {
      total: bulkParsed.rows.length,
      passed,
      warnings,
      errors,
      unassigned,
    };
  }, [bulkParsed.rows]);

  const filteredBulkRows = useMemo(() => {
    const query = bulkSearch.trim().toLowerCase();
    return bulkParsed.rows.filter((row) => {
      if (bulkFilter === 'errors' && row.result.errorCount === 0) return false;
      if (
        bulkFilter === 'warnings' &&
        (row.result.errorCount > 0 || row.result.warningCount === 0)
      ) {
        return false;
      }
      if (bulkFilter === 'unassigned' && row.result.ga4?.channel !== 'Unassigned') return false;
      if (
        bulkFilter === 'passed' &&
        (row.result.errorCount > 0 || row.result.warningCount > 0)
      ) {
        return false;
      }

      if (!query) return true;
      const haystack = [
        row.result.url,
        row.label ?? '',
        row.result.ga4?.channel ?? '',
        ...row.result.issues.map((i) => i.code),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [bulkParsed.rows, bulkFilter, bulkSearch]);

  const handleCopyText = async (text: string, rowId?: number) => {
    try {
      await navigator.clipboard.writeText(text);
      if (rowId === undefined) {
        setCopiedFixed(true);
        setTimeout(() => setCopiedFixed(false), 1800);
      } else {
        setCopiedRowId(rowId);
        setTimeout(() => setCopiedRowId(null), 1800);
      }
    } catch {
      // Clipboard API may be unavailable in restricted contexts; ignore silently.
    }
  };

  const loadCsvFile = async (file: File) => {
    setCsvError(null);
    if (!file.name.toLowerCase().endsWith('.csv') && file.type !== 'text/csv' && file.type !== '') {
      setCsvError('Please upload a .csv file.');
      return;
    }
    const content = await file.text();
    setCsvFileName(file.name);
    setCsvColumnOverride('');
    setCsvRawContent(content);
    setBulkFilter('all');
    setExpandedRowId(null);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void loadCsvFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void loadCsvFile(file);
    }
  };

  const handleLoadSampleCsv = () => {
    setCsvError(null);
    setCsvFileName('sample-campaigns.csv');
    setCsvColumnOverride('');
    setCsvRawContent(SAMPLE_CSV);
    setBulkFilter('all');
    setExpandedRowId(null);
  };

  const handleExportCsv = () => {
    if (bulkParsed.rows.length === 0) return;
    const header = [
      'location',
      'label',
      'url',
      'status',
      'ga4_channel',
      'error_count',
      'warning_count',
      'issue_codes',
      'fixed_url',
    ];
    const lines = [header.join(',')];

    for (const row of bulkParsed.rows) {
      const status =
        row.result.errorCount > 0
          ? 'ERROR'
          : row.result.warningCount > 0
            ? 'WARNING'
            : 'PASS';
      const cells = [
        row.location,
        row.label ?? '',
        row.result.url,
        status,
        row.result.ga4?.channel ?? 'Invalid URL',
        String(row.result.errorCount),
        String(row.result.warningCount),
        row.result.issues.map((i) => i.code).join('; '),
        row.result.fixedUrl ?? '',
      ];
      lines.push(cells.map(escapeCsvCell).join(','));
    }

    const blob = new Blob([`${lines.join('\n')}\n`], { type: 'text/csv;charset=utf-8;' });
    const downloadUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = downloadUrl;
    const baseName = csvFileName ? csvFileName.replace(/\.csv$/i, '') : 'utm-check';
    link.download = `${baseName}-report.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(downloadUrl);
  };

  const inspectInSingleTab = (url: string) => {
    setUrlInput(url);
    setActiveTab('single');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const channelTone = getChannelTone(singleResult?.ga4?.channel ?? null);

  return (
    <div className="min-h-screen flex flex-col">
      {/* Header */}
      <header className="border-b border-[#e4e1d8] bg-white/90 backdrop-blur-sm sticky top-0 z-20">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#141517] text-[#10b981] font-bold text-sm select-none">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polyline points="20 6 9 17 4 12" />
              </svg>
            </div>
            <div>
              <h1 className="text-base font-bold tracking-[-0.02em] text-[#141517] leading-tight">
                utm-check
              </h1>
              <p className="text-xs text-[#525660]">
                GA4-Aware UTM Linter &amp; Channel Checker
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <span className="hidden sm:inline-flex items-center rounded-md bg-[#f2f0eb] px-2.5 py-1 font-medium text-[#525660]">
              100% Client-Side · Zero Tracking
            </span>
            <a
              href="https://github.com/admazes-gerald/utm-check"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md border border-[#e4e1d8] bg-white px-2.5 py-1.5 font-medium text-[#141517] hover:border-[#cfcabe] hover:bg-[#faf9f6] transition-colors"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z" />
              </svg>
              GitHub
            </a>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-7 sm:px-6">
        {/* Top Controls: Mode Switcher + Optional Governance Config */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Validation mode"
            className="inline-flex rounded-lg border border-[#e4e1d8] bg-[#f2f0eb] p-1"
          >
            <button
              id="tab-single-url"
              type="button"
              role="tab"
              aria-selected={activeTab === 'single'}
              onClick={() => setActiveTab('single')}
              className={`tab-button rounded-md px-4 py-1.5 text-sm font-semibold ${
                activeTab === 'single'
                  ? 'bg-white text-[#141517] shadow-xs'
                  : 'text-[#525660] hover:text-[#141517]'
              }`}
            >
              Single URL
            </button>
            <button
              id="tab-bulk-csv"
              type="button"
              role="tab"
              aria-selected={activeTab === 'bulk'}
              onClick={() => setActiveTab('bulk')}
              className={`tab-button rounded-md px-4 py-1.5 text-sm font-semibold ${
                activeTab === 'bulk'
                  ? 'bg-white text-[#141517] shadow-xs'
                  : 'text-[#525660] hover:text-[#141517]'
              }`}
            >
              Bulk CSV
              {bulkStats.total > 0 && (
                <span className="ml-1.5 rounded-full bg-[#e4e1d8] px-1.5 py-0.5 text-[11px] font-semibold text-[#141517]">
                  {bulkStats.total}
                </span>
              )}
            </button>
          </div>

          <button
            id="toggle-governance-config"
            type="button"
            onClick={() => setShowConfig((v) => !v)}
            className="inline-flex items-center gap-2 rounded-lg border border-[#e4e1d8] bg-white px-3 py-1.5 text-xs font-medium text-[#525660] hover:border-[#cfcabe] hover:text-[#141517] transition-colors"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <line x1="4" y1="21" x2="4" y2="14" />
              <line x1="4" y1="10" x2="4" y2="3" />
              <line x1="12" y1="21" x2="12" y2="12" />
              <line x1="12" y1="8" x2="12" y2="3" />
              <line x1="20" y1="21" x2="20" y2="16" />
              <line x1="20" y1="12" x2="20" y2="3" />
              <line x1="1" y1="14" x2="7" y2="14" />
              <line x1="9" y1="8" x2="15" y2="8" />
              <line x1="17" y1="16" x2="23" y2="16" />
            </svg>
            Governance Rules
            {activeConfigCount > 0 && (
              <span className="rounded-full bg-[#141517] px-1.5 py-0.5 text-[10px] font-semibold text-white">
                {activeConfigCount}
              </span>
            )}
          </button>
        </div>

        {/* Collapsible Governance Rules Drawer */}
        {showConfig && (
          <section
            aria-label="Custom governance rules"
            className="workbench-surface animate-panel mb-6 rounded-xl p-4 sm:p-5"
          >
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-[#141517]">
                  Optional Team Governance Rules
                </h2>
                <p className="text-xs text-[#525660]">
                  Mirrors <code className="mono-code">utm.config.json</code>. Leave blank for
                  zero-config defaults.
                </p>
              </div>
              {activeConfigCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setOwnDomainsText('');
                    setAllowedSourcesText('');
                    setAllowedMediumsText('');
                    setWhitespaceSep('_');
                  }}
                  className="text-xs font-medium text-[#525660] hover:text-[#141517] underline underline-offset-2"
                >
                  Reset
                </button>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-[#525660]">
                  Own Domains (flag internal UTMs)
                </span>
                <input
                  id="config-own-domains"
                  type="text"
                  value={ownDomainsText}
                  onChange={(e) => setOwnDomainsText(e.target.value)}
                  placeholder="internal.example.com"
                  className="mono-code rounded-lg border border-[#e4e1d8] bg-[#faf9f6] px-2.5 py-1.5 text-xs text-[#141517] placeholder:text-[#989ca6] focus:border-[#141517] focus:bg-white focus:outline-none"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-[#525660]">Allowed Sources</span>
                <input
                  id="config-allowed-sources"
                  type="text"
                  value={allowedSourcesText}
                  onChange={(e) => setAllowedSourcesText(e.target.value)}
                  placeholder="google, facebook, klaviyo"
                  className="mono-code rounded-lg border border-[#e4e1d8] bg-[#faf9f6] px-2.5 py-1.5 text-xs text-[#141517] placeholder:text-[#989ca6] focus:border-[#141517] focus:bg-white focus:outline-none"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-[#525660]">Allowed Mediums</span>
                <input
                  id="config-allowed-mediums"
                  type="text"
                  value={allowedMediumsText}
                  onChange={(e) => setAllowedMediumsText(e.target.value)}
                  placeholder="cpc, paid_social, email"
                  className="mono-code rounded-lg border border-[#e4e1d8] bg-[#faf9f6] px-2.5 py-1.5 text-xs text-[#141517] placeholder:text-[#989ca6] focus:border-[#141517] focus:bg-white focus:outline-none"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-[#525660]">Space Separator</span>
                <select
                  id="config-space-sep"
                  value={whitespaceSep}
                  onChange={(e) => setWhitespaceSep(e.target.value === '-' ? '-' : '_')}
                  className="rounded-lg border border-[#e4e1d8] bg-[#faf9f6] px-2.5 py-1.5 text-xs text-[#141517] focus:border-[#141517] focus:bg-white focus:outline-none"
                >
                  <option value="_">Underscore (spring_sale)</option>
                  <option value="-">Hyphen (spring-sale)</option>
                </select>
              </label>
            </div>
          </section>
        )}

        {/* ================= SINGLE URL TAB ================= */}
        {activeTab === 'single' && (
          <div className="animate-panel flex flex-col gap-5">
            {/* URL Input Box */}
            <section className="workbench-surface rounded-xl p-5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <label
                  htmlFor="single-url-input"
                  className="text-xs font-semibold uppercase tracking-wider text-[#525660]"
                >
                  Campaign URL to Inspect
                </label>
                {urlInput && (
                  <button
                    id="clear-url-btn"
                    type="button"
                    onClick={() => setUrlInput('')}
                    className="text-xs font-medium text-[#767b87] hover:text-[#141517] transition-colors"
                  >
                    Clear
                  </button>
                )}
              </div>

              <textarea
                id="single-url-input"
                rows={2}
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="Paste a campaign URL, e.g. https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=spring"
                spellCheck={false}
                className="mono-code w-full resize-y rounded-lg border border-[#e4e1d8] bg-[#faf9f6] px-3.5 py-3 text-sm leading-relaxed text-[#141517] placeholder:text-[#989ca6] focus:border-[#141517] focus:bg-white focus:outline-none"
              />

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-[#767b87]">Try an example:</span>
                {EXAMPLE_PRESETS.map((preset) => {
                  const isActive = urlInput === preset.url;
                  return (
                    <button
                      key={preset.id}
                      id={`example-${preset.id}`}
                      type="button"
                      onClick={() => setUrlInput(preset.url)}
                      className={`example-pill rounded-full border px-3 py-1 text-xs font-medium ${
                        isActive
                          ? 'example-pill-active border-[#141517] bg-[#141517] text-white'
                          : 'border-[#e4e1d8] bg-[#faf9f6] text-[#3a3e47]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Live Single URL Results */}
            {singleResult ? (
              <>
                {/* Predicted GA4 Channel + Extracted Parameters */}
                <section className="workbench-surface rounded-xl p-5">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-2">
                      <span className="text-xs font-semibold uppercase tracking-wider text-[#767b87]">
                        Predicted GA4 Default Channel Group
                      </span>
                      <div className="flex flex-wrap items-center gap-3">
                        <span
                          id="ga4-channel-badge"
                          className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-1.5 text-base font-bold tracking-[-0.01em] ${channelTone.bg} ${channelTone.border} ${channelTone.text}`}
                        >
                          <span className={`h-2 w-2 rounded-full ${channelTone.dot}`} />
                          {singleResult.ga4 ? singleResult.ga4.channel : 'Invalid URL'}
                        </span>
                        <span className="text-xs font-medium text-[#525660]">
                          {singleResult.errorCount} error
                          {singleResult.errorCount === 1 ? '' : 's'} · {singleResult.warningCount}{' '}
                          warning{singleResult.warningCount === 1 ? '' : 's'}
                        </span>
                      </div>
                      {singleResult.ga4 && (
                        <p id="ga4-matched-rule" className="text-sm text-[#525660] leading-relaxed">
                          {singleResult.ga4.matchedRule}
                        </p>
                      )}
                      {singleResult.ga4?.fixHint && (
                        <div className="mt-2 rounded-lg border border-[#fde68a] bg-[#fffbeb] px-3.5 py-2.5 text-xs leading-relaxed text-[#92400e]">
                          <span className="font-semibold">Channel Hint: </span>
                          {singleResult.ga4.fixHint}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Extracted UTM Parameter Grid */}
                  {singleResult.valid && (
                    <div className="mt-5 border-t border-[#e4e1d8] pt-4">
                      <h2 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-[#767b87]">
                        Extracted UTM Parameters
                      </h2>
                      <div className="grid gap-2 sm:grid-cols-3">
                        {Array.from(
                          new Set([
                            ...DEFAULT_REQUIRED_PARAMS,
                            ...Object.keys(singleResult.utms),
                          ]),
                        ).map((key) => {
                          const value = singleResult.utms[key as keyof typeof singleResult.utms];
                          const isMissing = value === undefined;
                          const isEmpty = value !== undefined && value.trim() === '';
                          return (
                            <div
                              key={key}
                              className={`rounded-lg border px-3 py-2 ${
                                isMissing
                                  ? 'border-dashed border-[#fecdd3] bg-[#fff1f2]/50'
                                  : isEmpty
                                    ? 'border-[#fde68a] bg-[#fffbeb]/60'
                                    : 'border-[#e4e1d8] bg-[#faf9f6]'
                              }`}
                            >
                              <div className="mono-code text-[11px] font-medium text-[#767b87]">
                                {key}
                              </div>
                              <div
                                className={`mono-code mt-0.5 truncate text-xs font-semibold ${
                                  isMissing
                                    ? 'text-[#be123c]'
                                    : isEmpty
                                      ? 'text-[#b45309]'
                                      : 'text-[#141517]'
                                }`}
                                title={isMissing ? 'missing' : value}
                              >
                                {isMissing ? '(missing)' : isEmpty ? '(empty)' : value}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </section>

                {/* Auto-Fixed URL Box */}
                {singleResult.fixedUrl && singleResult.fixesApplied.length > 0 && (
                  <section
                    id="auto-fixed-box"
                    className="rounded-xl border border-[#a7f3d0] bg-[#ecfdf5]/70 p-5"
                  >
                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-xs font-semibold uppercase tracking-wider text-[#047857]">
                          Auto-Fixed URL
                        </h2>
                        <p className="text-xs text-[#065f46]">
                          Cleaned structural issues, casing, encoding, and whitespace while
                          preserving non-UTM parameters.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          id="apply-fixed-url-btn"
                          type="button"
                          onClick={() => setUrlInput(singleResult.fixedUrl!)}
                          className="rounded-lg border border-[#6ee7b7] bg-white px-3 py-1.5 text-xs font-semibold text-[#047857] hover:bg-[#ecfdf5] transition-colors"
                        >
                          Apply Fix
                        </button>
                        <button
                          id="copy-fixed-url-btn"
                          type="button"
                          onClick={() => void handleCopyText(singleResult.fixedUrl!)}
                          className="rounded-lg bg-[#047857] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#065f46] transition-colors"
                        >
                          {copiedFixed ? 'Copied!' : 'Copy Fixed URL'}
                        </button>
                      </div>
                    </div>

                    <div className="mono-code break-all rounded-lg border border-[#a7f3d0] bg-white px-3.5 py-2.5 text-xs leading-relaxed text-[#141517]">
                      {singleResult.fixedUrl}
                    </div>

                    <ul className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#065f46]">
                      {singleResult.fixesApplied.map((change, idx) => (
                        <li key={idx}>• {change}</li>
                      ))}
                    </ul>
                  </section>
                )}

                {/* Lint Diagnostics */}
                <section className="workbench-surface rounded-xl p-5">
                  <div className="mb-3 flex items-center justify-between">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-[#767b87]">
                      Lint Diagnostics ({singleResult.issues.length})
                    </h2>
                  </div>

                  {singleResult.issues.length === 0 ? (
                    <div className="flex items-center gap-3 rounded-lg border border-[#a7f3d0] bg-[#ecfdf5] px-4 py-3.5 text-sm font-medium text-[#047857]">
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                        <polyline points="22 4 12 14.01 9 11.01" />
                      </svg>
                      All checks passed with zero errors and zero warnings — ready to launch.
                    </div>
                  ) : (
                    <ul id="diagnostics-list" className="flex flex-col gap-2.5">
                      {singleResult.issues.map((issue, idx) => (
                        <IssueRow key={`${issue.code}-${issue.param ?? idx}`} issue={issue} />
                      ))}
                    </ul>
                  )}
                </section>
              </>
            ) : (
              <div className="workbench-subtle rounded-xl px-6 py-10 text-center text-sm text-[#525660]">
                Paste a campaign URL above or pick an example preset to inspect its GA4 channel and
                UTM hygiene.
              </div>
            )}
          </div>
        )}

        {/* ================= BULK CSV TAB ================= */}
        {activeTab === 'bulk' && (
          <div className="animate-panel flex flex-col gap-5">
            {/* Drag-and-Drop CSV Zone */}
            <section className="workbench-surface rounded-xl p-5">
              <div
                id="csv-dropzone"
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={`cursor-pointer rounded-xl px-6 py-8 text-center ${
                  isDragging ? 'dropzone-active' : 'dropzone-idle'
                }`}
              >
                <input
                  ref={fileInputRef}
                  id="csv-file-input"
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <div className="mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-lg bg-[#f2f0eb] text-[#141517]">
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="17 8 12 3 7 8" />
                    <line x1="12" y1="3" x2="12" y2="15" />
                  </svg>
                </div>
                <p className="text-sm font-semibold text-[#141517]">
                  {csvFileName
                    ? `Loaded: ${csvFileName} (drop another CSV to replace)`
                    : 'Drop a campaign CSV here, or click to browse'}
                </p>
                <p className="mt-1 text-xs text-[#525660]">
                  Processed 100% locally in your browser — your campaign links never leave this
                  device.
                </p>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <button
                  id="load-sample-csv-btn"
                  type="button"
                  onClick={handleLoadSampleCsv}
                  className="rounded-lg border border-[#e4e1d8] bg-[#faf9f6] px-3 py-1.5 text-xs font-semibold text-[#141517] hover:border-[#cfcabe] hover:bg-white transition-colors"
                >
                  Load Sample Campaigns CSV (8 rows)
                </button>

                {bulkParsed.headers.length > 0 && (
                  <label className="flex items-center gap-2 text-xs text-[#525660]">
                    <span>URL column:</span>
                    <select
                      id="csv-column-select"
                      value={csvColumnOverride || bulkParsed.columnName}
                      onChange={(e) => setCsvColumnOverride(e.target.value)}
                      className="mono-code rounded-md border border-[#e4e1d8] bg-white px-2 py-1 text-xs text-[#141517] focus:border-[#141517] focus:outline-none"
                    >
                      {bulkParsed.headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              {(csvError || bulkParsed.error) && (
                <div className="mt-3 rounded-lg border border-[#fecdd3] bg-[#fff1f2] px-3.5 py-2.5 text-xs font-medium text-[#be123c]">
                  {csvError ?? bulkParsed.error}
                </div>
              )}
            </section>

            {/* Bulk Summary + Filterable Table */}
            {bulkParsed.rows.length > 0 && (
              <>
                {/* Summary Bar */}
                <section
                  aria-label="Bulk audit summary"
                  className="grid grid-cols-2 gap-3 sm:grid-cols-5"
                >
                  {(
                    [
                      {
                        key: 'all' as BulkFilter,
                        label: 'Total URLs',
                        value: bulkStats.total,
                        valueClass: 'text-[#141517]',
                      },
                      {
                        key: 'passed' as BulkFilter,
                        label: 'Passed',
                        value: bulkStats.passed,
                        valueClass: 'text-[#047857]',
                      },
                      {
                        key: 'warnings' as BulkFilter,
                        label: 'Warnings',
                        value: bulkStats.warnings,
                        valueClass: 'text-[#b45309]',
                      },
                      {
                        key: 'errors' as BulkFilter,
                        label: 'Errors',
                        value: bulkStats.errors,
                        valueClass: 'text-[#be123c]',
                      },
                      {
                        key: 'unassigned' as BulkFilter,
                        label: 'Unassigned',
                        value: bulkStats.unassigned,
                        valueClass: 'text-[#b45309]',
                      },
                    ] as const
                  ).map((tile) => {
                    const active = bulkFilter === tile.key;
                    return (
                      <button
                        key={tile.key}
                        type="button"
                        onClick={() => setBulkFilter(tile.key)}
                        className={`workbench-surface rounded-xl px-4 py-3 text-left transition-all ${
                          active ? 'ring-2 ring-[#141517]' : 'hover:border-[#cfcabe]'
                        }`}
                      >
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-[#767b87]">
                          {tile.label}
                        </div>
                        <div className={`mt-1 text-2xl font-bold tabular-nums ${tile.valueClass}`}>
                          {tile.value}
                        </div>
                      </button>
                    );
                  })}
                </section>

                {/* Filter Toolbar + Export Button */}
                <section className="workbench-surface rounded-xl overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e4e1d8] px-4 py-3 bg-[#faf9f6]">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        id="bulk-search-input"
                        type="search"
                        value={bulkSearch}
                        onChange={(e) => setBulkSearch(e.target.value)}
                        placeholder="Filter by URL, channel, or rule..."
                        className="w-56 sm:w-64 rounded-lg border border-[#e4e1d8] bg-white px-3 py-1.5 text-xs text-[#141517] placeholder:text-[#989ca6] focus:border-[#141517] focus:outline-none"
                      />
                      <span className="text-xs text-[#767b87]">
                        Showing {filteredBulkRows.length} of {bulkStats.total}
                      </span>
                    </div>

                    <button
                      id="export-csv-btn"
                      type="button"
                      onClick={handleExportCsv}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#141517] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2a2c31] transition-colors"
                    >
                      <svg
                        width="13"
                        height="13"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                        <polyline points="7 10 12 15 17 10" />
                        <line x1="12" y1="15" x2="12" y2="3" />
                      </svg>
                      Export Report CSV
                    </button>
                  </div>

                  {/* Results Table */}
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#e4e1d8] bg-white text-[11px] font-semibold uppercase tracking-wider text-[#767b87]">
                          <th className="px-4 py-2.5">Row</th>
                          <th className="px-3 py-2.5">Status</th>
                          <th className="px-3 py-2.5">GA4 Channel</th>
                          <th className="px-3 py-2.5">URL &amp; Diagnostics</th>
                          <th className="px-4 py-2.5 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#e4e1d8]">
                        {filteredBulkRows.map((row) => {
                          const { result } = row;
                          const isError = result.errorCount > 0;
                          const isWarn = !isError && result.warningCount > 0;
                          const tone = getChannelTone(result.ga4?.channel ?? null);
                          const isExpanded = expandedRowId === row.id;

                          return (
                            <tr
                              key={row.id}
                              className="align-top hover:bg-[#faf9f6]/80 transition-colors"
                            >
                              <td className="px-4 py-3 whitespace-nowrap">
                                <div className="mono-code font-medium text-[#525660]">
                                  {row.location}
                                </div>
                                {row.label && (
                                  <div className="mt-0.5 max-w-[140px] truncate text-[11px] text-[#767b87]">
                                    {row.label}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-3 whitespace-nowrap">
                                <span
                                  className={`inline-flex rounded px-2 py-0.5 text-[11px] font-semibold ${
                                    isError
                                      ? 'bg-[#fff1f2] text-[#be123c] ring-1 ring-inset ring-[#fecdd3]'
                                      : isWarn
                                        ? 'bg-[#fffbeb] text-[#b45309] ring-1 ring-inset ring-[#fde68a]'
                                        : 'bg-[#ecfdf5] text-[#047857] ring-1 ring-inset ring-[#a7f3d0]'
                                  }`}
                                >
                                  {isError
                                    ? `${result.errorCount}E${result.warningCount ? `/${result.warningCount}W` : ''}`
                                    : isWarn
                                      ? `${result.warningCount}W`
                                      : 'PASS'}
                                </span>
                              </td>
                              <td className="px-3 py-3 whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-semibold ${tone.bg} ${tone.border} ${tone.text}`}
                                >
                                  <span className={`h-1.5 w-1.5 rounded-full ${tone.dot}`} />
                                  {result.ga4?.channel ?? 'Invalid'}
                                </span>
                              </td>
                              <td className="px-3 py-3 max-w-md">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedRowId(isExpanded ? null : row.id)
                                  }
                                  className="mono-code block max-w-full truncate text-left text-[#141517] hover:underline"
                                  title={result.url}
                                >
                                  {result.url}
                                </button>
                                {result.issues.length > 0 && !isExpanded && (
                                  <div className="mt-1 flex flex-wrap gap-1">
                                    {result.issues.map((issue, idx) => (
                                      <span
                                        key={idx}
                                        className={`mono-code rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                          issue.severity === 'error'
                                            ? 'bg-[#fff1f2] text-[#be123c]'
                                            : 'bg-[#fffbeb] text-[#b45309]'
                                        }`}
                                      >
                                        {issue.code}
                                      </span>
                                    ))}
                                  </div>
                                )}

                                {isExpanded && (
                                  <div className="mt-2.5 space-y-2 rounded-lg border border-[#e4e1d8] bg-white p-3">
                                    {result.ga4 && (
                                      <p className="text-[11px] text-[#525660]">
                                        <span className="font-semibold text-[#141517]">
                                          GA4 Rule:{' '}
                                        </span>
                                        {result.ga4.matchedRule}
                                      </p>
                                    )}
                                    {result.issues.length > 0 ? (
                                      <ul className="space-y-1.5">
                                        {result.issues.map((issue, idx) => (
                                          <li key={idx} className="text-[11px] leading-relaxed">
                                            <span
                                              className={`mono-code font-semibold ${
                                                issue.severity === 'error'
                                                  ? 'text-[#be123c]'
                                                  : 'text-[#b45309]'
                                              }`}
                                            >
                                              {issue.code}
                                            </span>
                                            {issue.param ? ` (${issue.param})` : ''}:{' '}
                                            <span className="text-[#2c2f36]">{issue.message}</span>
                                            {issue.suggestion && (
                                              <div className="text-[#047857]">
                                                ↳ {issue.suggestion}
                                              </div>
                                            )}
                                          </li>
                                        ))}
                                      </ul>
                                    ) : (
                                      <p className="text-[11px] font-medium text-[#047857]">
                                        All checks passed.
                                      </p>
                                    )}
                                    {result.fixedUrl && result.fixesApplied.length > 0 && (
                                      <div className="rounded border border-[#a7f3d0] bg-[#ecfdf5]/60 p-2">
                                        <div className="mb-1 flex items-center justify-between gap-2">
                                          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#047857]">
                                            Auto-Fixed URL
                                          </span>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              void handleCopyText(result.fixedUrl!, row.id)
                                            }
                                            className="text-[11px] font-semibold text-[#047857] hover:underline"
                                          >
                                            {copiedRowId === row.id ? 'Copied!' : 'Copy'}
                                          </button>
                                        </div>
                                        <div className="mono-code break-all text-[11px] text-[#141517]">
                                          {result.fixedUrl}
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap text-right">
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedRowId(isExpanded ? null : row.id)
                                    }
                                    className="text-xs font-medium text-[#525660] hover:text-[#141517]"
                                  >
                                    {isExpanded ? 'Hide' : 'Details'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => inspectInSingleTab(result.url)}
                                    className="rounded border border-[#e4e1d8] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#141517] hover:border-[#cfcabe]"
                                  >
                                    Inspect
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}

                        {filteredBulkRows.length === 0 && (
                          <tr>
                            <td
                              colSpan={5}
                              className="px-4 py-8 text-center text-xs text-[#767b87]"
                            >
                              No rows match the current filter.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              </>
            )}
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-[#e4e1d8] bg-white/60 py-4 text-center text-xs text-[#767b87]">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 flex flex-wrap items-center justify-between gap-2">
          <span>
            Powered by <code className="mono-code text-[#141517]">utm-check</code> core engine (0
            runtime dependencies)
          </span>
          <span>
            CLI: <code className="mono-code text-[#141517]">npx utm-check &lt;url-or-file&gt;</code>
          </span>
        </div>
      </footer>
    </div>
  );
}
