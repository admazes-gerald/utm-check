import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  lintUrl,
  STANDARD_UTM_PARAMS,
  type StandardUtmParam,
  type UtmConfig,
} from '../core';
import {
  computeSummary,
  formatJsonReport,
  formatPrettyReport,
  type CheckedEntry,
  type CliReport,
  type ScanMode,
} from './formatter';
import {
  extractUrlsFromCsv,
  extractUrlsFromHtml,
  extractUrlsFromMarkdown,
  extractUrlsFromText,
  type ScannedUrl,
} from './scanners';

export const CLI_VERSION = '0.1.0';

const DEFAULT_CONFIG_FILES = ['utm.config.json', 'utm.config.yaml', 'utm.config.yml'] as const;
const STANDARD_UTM_SET: ReadonlySet<string> = new Set<string>(STANDARD_UTM_PARAMS);

export interface CliRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface CliOptions {
  cwd?: string;
}

function getHelpText(): string {
  return `utm-check v${CLI_VERSION} — GA4-aware UTM linter & default channel grouping checker

Usage:
  utm-check <url-or-file> [options]

Targets:
  <url>                 Validate a single http(s) URL
  <file.csv>            Scan all URLs in a CSV (auto-detects URL column or use --column)
  <file.html|htm>       Extract and lint links from HTML files (e.g. email templates)
  <file.md|markdown>    Extract and lint links from Markdown documents
  <file.txt>            Lint one URL per line (ignores blank lines and # comments)

Options:
  -c, --config <path>   Path to utm.config.json or utm.config.yaml
      --no-config       Disable automatic config discovery in current directory
      --column <name>   CSV column header name containing URLs
      --json            Output machine-readable JSON (for CI/CD pipelines)
      --strict          Exit with code 1 on warnings as well as errors
  -h, --help            Show this help message
  -v, --version         Show CLI version

Exit Codes:
  0   All URLs passed with zero errors (warnings allowed unless --strict is set)
  1   One or more errors found (or warnings when --strict is set), or invalid usage

Examples:
  utm-check "https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=spring"
  utm-check ./examples/sample-campaigns.csv
  utm-check ./examples/sample-email.html --config ./examples/utm.config.json
  utm-check ./examples/sample-campaigns.csv --json --strict
`;
}

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function stripInlineYamlComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble) {
      return line.slice(0, i);
    }
  }
  return line;
}

/**
 * Lightweight zero-dependency parser for flat YAML config files
 * (`key: value`, `key: [a, b]`, and block lists `- item`).
 */
export function parseSimpleYaml(content: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const lines = content.split(/\r?\n/);
  let currentListKey: string | null = null;

  for (const rawLine of lines) {
    const line = stripInlineYamlComment(rawLine).trimEnd();
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('- ')) {
      if (!currentListKey) {
        throw new Error(`Unexpected YAML list item outside a key: "${trimmed}"`);
      }
      const list = result[currentListKey] as string[];
      list.push(stripQuotes(trimmed.slice(2)));
      continue;
    }

    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) {
      throw new Error(`Invalid YAML line: "${trimmed}"`);
    }

    const key = stripQuotes(trimmed.slice(0, colonIdx));
    const rest = trimmed.slice(colonIdx + 1).trim();

    if (rest === '') {
      result[key] = [];
      currentListKey = key;
    } else if (rest.startsWith('[') && rest.endsWith(']')) {
      const inner = rest.slice(1, -1).trim();
      result[key] = inner
        ? inner.split(',').map((item) => stripQuotes(item)).filter(Boolean)
        : [];
      currentListKey = null;
    } else {
      result[key] = stripQuotes(rest);
      currentListKey = null;
    }
  }

  return result;
}

function validateConfig(raw: unknown, filePath: string): UtmConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`Config file "${filePath}" must contain a JSON/YAML object.`);
  }

  const obj = raw as Record<string, unknown>;
  const config: UtmConfig = {};

  const parseStringArray = (key: string): string[] | undefined => {
    if (obj[key] === undefined) return undefined;
    if (!Array.isArray(obj[key]) || !obj[key].every((v) => typeof v === 'string')) {
      throw new Error(`Config field "${key}" in "${filePath}" must be an array of strings.`);
    }
    return obj[key] as string[];
  };

  config.ownDomains = parseStringArray('ownDomains');
  config.allowedSources = parseStringArray('allowedSources');
  config.allowedMediums = parseStringArray('allowedMediums');
  config.allowedCampaigns = parseStringArray('allowedCampaigns');

  const req = parseStringArray('requiredParams');
  if (req !== undefined) {
    for (const p of req) {
      if (!STANDARD_UTM_SET.has(p)) {
        throw new Error(
          `Unknown parameter "${p}" in requiredParams of "${filePath}". Expected one of: ${STANDARD_UTM_PARAMS.join(', ')}.`,
        );
      }
    }
    config.requiredParams = req as StandardUtmParam[];
  }

  if (obj.whitespaceReplacement !== undefined) {
    if (obj.whitespaceReplacement !== '_' && obj.whitespaceReplacement !== '-') {
      throw new Error(
        `Config field "whitespaceReplacement" in "${filePath}" must be "_" or "-".`,
      );
    }
    config.whitespaceReplacement = obj.whitespaceReplacement;
  }

  return config;
}

export function loadConfigFile(filePath: string): UtmConfig {
  const rawContent = readFileSync(filePath, 'utf8');
  const ext = extname(filePath).toLowerCase();

  let parsed: unknown;
  if (ext === '.yaml' || ext === '.yml') {
    parsed = parseSimpleYaml(rawContent);
  } else {
    try {
      parsed = JSON.parse(rawContent);
    } catch (err) {
      throw new Error(
        `Failed to parse JSON config "${filePath}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  return validateConfig(parsed, filePath);
}

function resolveConfig(
  explicitConfig: string | undefined,
  noConfig: boolean,
  cwd: string,
): { config?: UtmConfig; configPath?: string } {
  if (explicitConfig) {
    const absPath = resolve(cwd, explicitConfig);
    if (!existsSync(absPath)) {
      throw new Error(`Config file not found: ${explicitConfig}`);
    }
    return { config: loadConfigFile(absPath), configPath: explicitConfig };
  }

  if (noConfig) {
    return {};
  }

  for (const candidate of DEFAULT_CONFIG_FILES) {
    const absPath = resolve(cwd, candidate);
    if (existsSync(absPath)) {
      return { config: loadConfigFile(absPath), configPath: candidate };
    }
  }

  return {};
}

function looksLikeFilePath(target: string): boolean {
  if (/^https?:\/\//i.test(target)) return false;
  if (
    target.startsWith('./') ||
    target.startsWith('../') ||
    target.startsWith('/') ||
    /^[a-zA-Z]:[\\/]/.test(target)
  ) {
    return true;
  }
  const ext = extname(target).toLowerCase();
  return ['.csv', '.html', '.htm', '.md', '.markdown', '.mdx', '.txt'].includes(ext);
}

function detectFileMode(filePath: string): ScanMode {
  const ext = extname(filePath).toLowerCase();
  if (ext === '.csv') return 'csv';
  if (ext === '.html' || ext === '.htm') return 'html';
  if (ext === '.md' || ext === '.markdown' || ext === '.mdx') return 'markdown';
  return 'text';
}

/**
 * Executes the `utm-check` CLI with the given arguments and returns
 * exit code and captured stdout/stderr strings.
 */
export function runCli(argv: string[], options?: CliOptions): CliRunResult {
  const cwd = options?.cwd ?? process.cwd();

  let parsedArgs: ReturnType<typeof parseArgs>;
  try {
    parsedArgs = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        config: { type: 'string', short: 'c' },
        'no-config': { type: 'boolean', default: false },
        column: { type: 'string' },
        json: { type: 'boolean', default: false },
        strict: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
        version: { type: 'boolean', short: 'v', default: false },
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      exitCode: 1,
      stdout: '',
      stderr: `Error: ${message}\nRun "utm-check --help" for usage information.\n`,
    };
  }

  const values = parsedArgs.values as {
    config?: string;
    'no-config'?: boolean;
    column?: string;
    json?: boolean;
    strict?: boolean;
    help?: boolean;
    version?: boolean;
  };

  if (values.help) {
    return { exitCode: 0, stdout: getHelpText(), stderr: '' };
  }

  if (values.version) {
    return { exitCode: 0, stdout: `${CLI_VERSION}\n`, stderr: '' };
  }

  const target = parsedArgs.positionals[0];
  if (!target) {
    return {
      exitCode: 1,
      stdout: '',
      stderr: 'Error: Missing target URL or file path.\nRun "utm-check --help" for usage information.\n',
    };
  }

  const strict = Boolean(values.strict);
  const jsonOutput = Boolean(values.json);

  let config: UtmConfig | undefined;
  let configPath: string | undefined;
  try {
    const resolved = resolveConfig(values.config, Boolean(values['no-config']), cwd);
    config = resolved.config;
    configPath = resolved.configPath;
  } catch (err) {
    return {
      exitCode: 1,
      stdout: '',
      stderr: `Error: ${err instanceof Error ? err.message : String(err)}\n`,
    };
  }

  let mode: ScanMode = 'url';
  let scanned: ScannedUrl[] = [];

  try {
    const isHttpUrl = /^https?:\/\//i.test(target);
    const resolvedFilePath = !isHttpUrl ? resolve(cwd, target) : null;

    if (resolvedFilePath && existsSync(resolvedFilePath)) {
      const content = readFileSync(resolvedFilePath, 'utf8');
      mode = detectFileMode(resolvedFilePath);

      if (mode === 'csv') {
        const csvResult = extractUrlsFromCsv(content, values.column);
        scanned = csvResult.items;
      } else if (mode === 'html') {
        scanned = extractUrlsFromHtml(content);
      } else if (mode === 'markdown') {
        scanned = extractUrlsFromMarkdown(content);
      } else {
        scanned = extractUrlsFromText(content);
      }
    } else if (looksLikeFilePath(target)) {
      return {
        exitCode: 1,
        stdout: '',
        stderr: `Error: File not found: ${target}\n`,
      };
    } else {
      mode = 'url';
      scanned = [{ url: target, location: 'input' }];
    }
  } catch (err) {
    return {
      exitCode: 1,
      stdout: '',
      stderr: `Error: ${err instanceof Error ? err.message : String(err)}\n`,
    };
  }

  const entries: CheckedEntry[] = scanned.map((item) => ({
    location: item.location,
    ...(item.label ? { label: item.label } : {}),
    result: lintUrl(item.url, config),
  }));

  const summary = computeSummary(entries, strict);
  const report: CliReport = {
    target,
    mode,
    strict,
    ...(configPath ? { configPath } : {}),
    summary,
    entries,
  };

  const stdout = jsonOutput ? formatJsonReport(report) : formatPrettyReport(report);
  const exitCode = summary.failed > 0 ? 1 : 0;

  return { exitCode, stdout, stderr: '' };
}

// Run automatically when executed as the CLI binary (including via npx/bin symlinks).
const currentFile = fileURLToPath(import.meta.url);
let invokedFile = '';
if (process.argv[1]) {
  try {
    invokedFile = realpathSync(process.argv[1]);
  } catch {
    invokedFile = resolve(process.argv[1]);
  }
}
if (invokedFile === currentFile || invokedFile.endsWith('/utm-check')) {
  const { exitCode, stdout, stderr } = runCli(process.argv.slice(2));
  if (stdout) process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr);
  process.exit(exitCode);
}
