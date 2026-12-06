import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parseSimpleYaml, runCli } from '../src/cli/index';
import {
  extractUrlsFromCsv,
  extractUrlsFromHtml,
  extractUrlsFromMarkdown,
  parseCsv,
} from '../src/cli/scanners';

const REPO_ROOT = resolve(__dirname, '..');
const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'utm-check-test-'));
  tempDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('CLI scanners', () => {
  it('parses RFC-4180 CSV with quoted commas, escaped quotes, BOM, and CRLF', () => {
    const csv =
      '\uFEFFname,notes,destination_url\r\n"Spring, Q2","Promo ""VIP""",https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=spring\r\n';
    const rows = parseCsv(csv);
    expect(rows).toEqual([
      ['name', 'notes', 'destination_url'],
      [
        'Spring, Q2',
        'Promo "VIP"',
        'https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=spring',
      ],
    ]);

    const extracted = extractUrlsFromCsv(csv);
    expect(extracted.columnName).toBe('destination_url');
    expect(extracted.items).toEqual([
      {
        url: 'https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=spring',
        location: 'row 2',
        label: 'Spring, Q2',
      },
    ]);
  });

  it('supports headerless CSV and explicit --column selection', () => {
    const headerless =
      'https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=a\nhttps://example.com/?utm_source=bing&utm_medium=cpc&utm_campaign=b\n';
    const res1 = extractUrlsFromCsv(headerless);
    expect(res1.items).toHaveLength(2);
    expect(res1.items[0]?.location).toBe('row 1');

    const customCol = 'id,landing\n1,https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=a\n';
    const res2 = extractUrlsFromCsv(customCol, 'landing');
    expect(res2.columnName).toBe('landing');
    expect(res2.items).toHaveLength(1);

    expect(() => extractUrlsFromCsv(customCol, 'nonexistent')).toThrow(/not found/i);
  });

  it('extracts HTTP(S) hrefs from HTML, decodes &amp;, and ignores mailto/anchors/templates', () => {
    const html = [
      '<html><body>',
      '  <a href="https://example.com/a?utm_source=klaviyo&amp;utm_medium=email&amp;utm_campaign=launch">A</a>',
      '  <a href="mailto:test@example.com">Mail</a>',
      '  <a href="#section">Top</a>',
      '  <a href="{{unsubscribe_url}}">Unsubscribe</a>',
      '  <a href="/relative/path">Relative</a>',
      '</body></html>',
    ].join('\n');

    const extracted = extractUrlsFromHtml(html);
    expect(extracted).toEqual([
      {
        url: 'https://example.com/a?utm_source=klaviyo&utm_medium=email&utm_campaign=launch',
        location: 'line 2',
      },
    ]);
  });

  it('extracts inline, reference, autolink, and bare URLs from Markdown while ignoring images and fenced code', () => {
    const md = [
      '# Campaign Docs',
      'Check out [our sale](https://example.com/sale?utm_source=partner&utm_medium=referral&utm_campaign=docs).',
      '![Logo](https://example.com/logo.png)',
      'Visit <https://example.com/auto?utm_source=google&utm_medium=cpc&utm_campaign=auto>.',
      'Bare link: https://example.com/bare?utm_source=bing&utm_medium=cpc&utm_campaign=bare.',
      '```bash',
      'https://example.com/ignored-in-code-block',
      '```',
      '[ref-link]: https://example.com/ref?utm_source=klaviyo&utm_medium=email&utm_campaign=ref',
    ].join('\n');

    const extracted = extractUrlsFromMarkdown(md);
    expect(extracted).toEqual([
      {
        url: 'https://example.com/sale?utm_source=partner&utm_medium=referral&utm_campaign=docs',
        location: 'line 2',
      },
      {
        url: 'https://example.com/auto?utm_source=google&utm_medium=cpc&utm_campaign=auto',
        location: 'line 4',
      },
      {
        url: 'https://example.com/bare?utm_source=bing&utm_medium=cpc&utm_campaign=bare',
        location: 'line 5',
      },
      {
        url: 'https://example.com/ref?utm_source=klaviyo&utm_medium=email&utm_campaign=ref',
        location: 'line 9',
      },
    ]);
  });
});

describe('parseSimpleYaml', () => {
  it('parses lists, inline arrays, scalar values, and comments', () => {
    const yaml = `
# Team config
ownDomains:
  - mysite.com # main site
  - app.mysite.com
requiredParams: [utm_source, utm_medium]
whitespaceReplacement: "-"
`;
    expect(parseSimpleYaml(yaml)).toEqual({
      ownDomains: ['mysite.com', 'app.mysite.com'],
      requiredParams: ['utm_source', 'utm_medium'],
      whitespaceReplacement: '-',
    });
  });
});

describe('runCli', () => {
  it('prints help and version cleanly', () => {
    const help = runCli(['--help']);
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain('Usage:');

    const version = runCli(['--version']);
    expect(version.exitCode).toBe(0);
    expect(version.stdout.trim()).toBe('0.1.0');
  });

  it('passes valid single URL with exit code 0 and reports Paid Search', () => {
    const res = runCli(
      ['https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=spring'],
      { cwd: REPO_ROOT },
    );
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toContain('Paid Search');
    expect(res.stdout).toContain('PASS');
  });

  it('allows warnings by default (exit 0) and fails with --strict (exit 1)', () => {
    const urlWithWarnings =
      'https://example.com/?utm_source=Facebook&utm_medium=paid_social&utm_campaign=Spring%20Sale';

    const normal = runCli([urlWithWarnings], { cwd: REPO_ROOT });
    expect(normal.exitCode).toBe(0);
    expect(normal.stdout).toContain('UPPERCASE_DETECTED');
    expect(normal.stdout).toContain('WHITESPACE_DETECTED');

    const strict = runCli([urlWithWarnings, '--strict'], { cwd: REPO_ROOT });
    expect(strict.exitCode).toBe(1);
  });

  it('outputs valid JSON in --json mode with exit code 1 when required params are missing', () => {
    const res = runCli(
      ['https://example.com/?utm_source=google&utm_medium=cpc', '--json'],
      { cwd: REPO_ROOT },
    );
    expect(res.exitCode).toBe(1);
    const parsed = JSON.parse(res.stdout);
    expect(parsed.mode).toBe('url');
    expect(parsed.summary.total).toBe(1);
    expect(parsed.summary.failed).toBe(1);
    expect(parsed.results[0].ga4.channel).toBe('Paid Search');
    expect(parsed.results[0].issues[0].code).toBe('MISSING_REQUIRED_PARAM');
  });

  it('scans examples/sample-campaigns.csv with and without examples/utm.config.json', () => {
    const noConfig = runCli(['./examples/sample-campaigns.csv', '--json'], { cwd: REPO_ROOT });
    expect(noConfig.exitCode).toBe(1);
    const report1 = JSON.parse(noConfig.stdout);
    expect(report1.mode).toBe('csv');
    expect(report1.summary.total).toBe(8);
    expect(report1.summary.unassigned).toBe(1);

    const withConfig = runCli(
      [
        './examples/sample-campaigns.csv',
        '--config',
        './examples/utm.config.json',
        '--column',
        'destination_url',
        '--json',
      ],
      { cwd: REPO_ROOT },
    );
    expect(withConfig.exitCode).toBe(1);
    const report2 = JSON.parse(withConfig.stdout);
    const internalRow = report2.results.find((r: { url: string }) =>
      r.url.includes('internal.example.com'),
    );
    expect(internalRow.issues.some((i: { code: string }) => i.code === 'INTERNAL_DOMAIN_UTM')).toBe(
      true,
    );
  });

  it('scans examples/sample-email.html and decodes HTML entities', () => {
    const res = runCli(['./examples/sample-email.html', '--json'], { cwd: REPO_ROOT });
    expect(res.exitCode).toBe(1);
    const report = JSON.parse(res.stdout);
    expect(report.mode).toBe('html');
    expect(report.summary.total).toBe(3);
    expect(report.results[0].ok).toBe(true);
    expect(report.results[0].ga4.channel).toBe('Email');
    expect(
      report.results[1].issues.some((i: { code: string }) => i.code === 'HASH_BEFORE_UTM'),
    ).toBe(true);
    expect(report.results[2].ga4.channel).toBe('Unassigned');
  });

  it('scans Markdown files and supports YAML config files', () => {
    const dir = createTempDir();
    const mdPath = join(dir, 'campaign.md');
    const yamlPath = join(dir, 'utm.config.yaml');

    writeFileSync(
      mdPath,
      [
        '# Launch Links',
        '- [Good](https://example.com/?utm_source=google&utm_medium=cpc&utm_campaign=launch)',
        '- [Internal](https://mysite.com/pricing?utm_source=docs&utm_medium=referral&utm_campaign=nav)',
      ].join('\n'),
    );
    writeFileSync(
      yamlPath,
      [
        'ownDomains:',
        '  - mysite.com',
        'allowedSources:',
        '  - google',
        'whitespaceReplacement: "-"',
      ].join('\n'),
    );

    const res = runCli([mdPath, '--config', yamlPath, '--json'], { cwd: dir });
    expect(res.exitCode).toBe(1);
    const report = JSON.parse(res.stdout);
    expect(report.mode).toBe('markdown');
    expect(report.summary.total).toBe(2);
    expect(report.results[0].ok).toBe(true);
    expect(
      report.results[1].issues.some((i: { code: string }) => i.code === 'INTERNAL_DOMAIN_UTM'),
    ).toBe(true);
  });

  it('returns exit code 1 with clear error message for missing files or missing target', () => {
    const missingTarget = runCli([]);
    expect(missingTarget.exitCode).toBe(1);
    expect(missingTarget.stderr).toContain('Missing target');

    const missingFile = runCli(['./does-not-exist.csv'], { cwd: REPO_ROOT });
    expect(missingFile.exitCode).toBe(1);
    expect(missingFile.stderr).toContain('File not found');
  });
});
