import pc from 'picocolors';
import type { GA4Channel, LintResult } from '../core';

export type ScanMode = 'url' | 'csv' | 'html' | 'markdown' | 'text';

export interface CheckedEntry {
  location: string;
  label?: string;
  result: LintResult;
}

export interface CliSummary {
  total: number;
  passed: number;
  failed: number;
  errors: number;
  warnings: number;
  unassigned: number;
}

export interface CliReport {
  target: string;
  mode: ScanMode;
  strict: boolean;
  configPath?: string;
  summary: CliSummary;
  entries: CheckedEntry[];
}

export function computeSummary(entries: CheckedEntry[], strict: boolean): CliSummary {
  let passed = 0;
  let failed = 0;
  let errors = 0;
  let warnings = 0;
  let unassigned = 0;

  for (const { result } of entries) {
    errors += result.errorCount;
    warnings += result.warningCount;
    if (result.ga4?.channel === 'Unassigned') {
      unassigned++;
    }
    const entryFailed = result.errorCount > 0 || (strict && result.warningCount > 0);
    if (entryFailed) {
      failed++;
    } else {
      passed++;
    }
  }

  return {
    total: entries.length,
    passed,
    failed,
    errors,
    warnings,
    unassigned,
  };
}

function formatChannelBadge(channel: GA4Channel | null): string {
  if (!channel) {
    return pc.red('Invalid URL');
  }
  if (channel === 'Unassigned') {
    return pc.yellow(pc.bold('Unassigned'));
  }
  if (channel === 'Direct') {
    return pc.cyan('Direct');
  }
  return pc.green(pc.bold(channel));
}

function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1)}…`;
}

function formatSingleUrlReport(report: CliReport): string {
  const entry = report.entries[0];
  if (!entry) {
    return pc.dim('No URL to check.\n');
  }

  const { result } = entry;
  const lines: string[] = [];

  lines.push('');
  lines.push(`${pc.bold('URL:')}     ${result.url}`);

  if (result.ga4) {
    lines.push(`${pc.bold('Channel:')} ${formatChannelBadge(result.ga4.channel)}`);
    lines.push(`${pc.bold('Rule:')}    ${pc.dim(result.ga4.matchedRule)}`);
  } else {
    lines.push(`${pc.bold('Channel:')} ${formatChannelBadge(null)}`);
  }

  const utmEntries = Object.entries(result.utms).filter(
    ([, val]) => val !== undefined,
  );
  if (utmEntries.length > 0) {
    const formattedUtms = utmEntries
      .map(([k, v]) => `${pc.cyan(k)}=${v === '' ? pc.dim('(empty)') : v}`)
      .join('  ');
    lines.push(`${pc.bold('UTMs:')}    ${formattedUtms}`);
  }

  lines.push('');

  if (result.issues.length === 0) {
    lines.push(pc.green('✓ All checks passed with 0 errors and 0 warnings.'));
  } else {
    for (const issue of result.issues) {
      const badge =
        issue.severity === 'error'
          ? pc.bgRed(pc.white(' ERROR '))
          : pc.bgYellow(pc.black(' WARN  '));
      const paramSuffix = issue.param ? pc.dim(` (${issue.param})`) : '';
      lines.push(`${badge} ${pc.bold(issue.code)}${paramSuffix}`);
      lines.push(`        ${issue.message}`);
      if (issue.suggestion) {
        lines.push(`        ${pc.dim('↳')} ${pc.cyan(issue.suggestion)}`);
      }
    }
  }

  if (result.fixedUrl && result.fixesApplied.length > 0) {
    lines.push('');
    lines.push(pc.bold('Auto-fixed URL:'));
    lines.push(`  ${pc.green(result.fixedUrl)}`);
    for (const change of result.fixesApplied) {
      lines.push(`  ${pc.dim('•')} ${pc.dim(change)}`);
    }
  }

  lines.push('');
  const statusLine =
    report.summary.failed === 0
      ? pc.green(`PASS (${result.errorCount} errors, ${result.warningCount} warnings)`)
      : pc.red(
          `FAIL (${result.errorCount} errors, ${result.warningCount} warnings${report.strict ? ', --strict' : ''})`,
        );
  lines.push(statusLine);
  lines.push('');

  return lines.join('\n');
}

function formatMultiUrlReport(report: CliReport): string {
  const lines: string[] = [];

  lines.push('');
  lines.push(
    `${pc.bold('utm-check')} ${pc.dim(`(${report.mode})`)} ${report.target}${
      report.configPath ? pc.dim(` [config: ${report.configPath}]`) : ''
    }`,
  );

  if (report.entries.length === 0) {
    lines.push(pc.yellow('No HTTP(S) URLs found in target.'));
    lines.push('');
    return lines.join('\n');
  }

  lines.push('');

  // Compact aligned overview table
  const locWidth = Math.max(8, ...report.entries.map((e) => e.location.length));
  const chanWidth = Math.max(
    'GA4 CHANNEL'.length,
    ...report.entries.map((e) => (e.result.ga4?.channel ?? 'Invalid').length),
  );

  const header = `${'LOCATION'.padEnd(locWidth)}  ${'STATUS'.padEnd(6)}  ${'GA4 CHANNEL'.padEnd(chanWidth)}  ${'ISSUES'.padEnd(9)}  URL`;
  lines.push(pc.dim(header));
  lines.push(pc.dim('─'.repeat(Math.min(100, header.length + 28))));

  for (const entry of report.entries) {
    const { result, location } = entry;
    const isFail = result.errorCount > 0 || (report.strict && result.warningCount > 0);
    const isWarn = !isFail && result.warningCount > 0;

    const statusPlain = isFail ? 'FAIL' : isWarn ? 'WARN' : 'PASS';
    const statusColored = isFail
      ? pc.red(statusPlain.padEnd(6))
      : isWarn
        ? pc.yellow(statusPlain.padEnd(6))
        : pc.green(statusPlain.padEnd(6));

    const channelName = result.ga4?.channel ?? 'Invalid';
    const channelColored =
      channelName === 'Invalid'
        ? pc.red(channelName.padEnd(chanWidth))
        : channelName === 'Unassigned'
          ? pc.yellow(channelName.padEnd(chanWidth))
          : channelName === 'Direct'
            ? pc.cyan(channelName.padEnd(chanWidth))
            : pc.green(channelName.padEnd(chanWidth));

    const issueSummary = `${result.errorCount}E/${result.warningCount}W`.padEnd(9);
    const issueColored =
      result.errorCount > 0
        ? pc.red(issueSummary)
        : result.warningCount > 0
          ? pc.yellow(issueSummary)
          : pc.dim(issueSummary);

    lines.push(
      `${pc.dim(location.padEnd(locWidth))}  ${statusColored}  ${channelColored}  ${issueColored}  ${truncate(result.url, 64)}`,
    );
  }

  // Detailed diagnostics for entries with issues
  const withIssues = report.entries.filter((e) => e.result.issues.length > 0);
  if (withIssues.length > 0) {
    lines.push('');
    lines.push(pc.bold('Diagnostics:'));

    for (const entry of withIssues) {
      const { location, label, result } = entry;
      const heading = label ? `${location} (${label})` : location;
      lines.push('');
      lines.push(`${pc.bold(heading)} ${pc.dim('—')} ${result.url}`);
      for (const issue of result.issues) {
        const icon = issue.severity === 'error' ? pc.red('✖') : pc.yellow('▲');
        const code = issue.severity === 'error' ? pc.red(issue.code) : pc.yellow(issue.code);
        const param = issue.param ? pc.dim(` [${issue.param}]`) : '';
        lines.push(`  ${icon} ${code}${param}: ${issue.message}`);
        if (issue.suggestion) {
          lines.push(`    ${pc.dim('↳')} ${pc.cyan(issue.suggestion)}`);
        }
      }
      if (result.fixedUrl && result.fixesApplied.length > 0) {
        lines.push(`  ${pc.dim('Fixed:')} ${pc.green(result.fixedUrl)}`);
      }
    }
  }

  // Summary bar
  const { total, passed, failed, errors, warnings, unassigned } = report.summary;
  lines.push('');
  lines.push(
    [
      pc.bold(`Summary: ${total} URL${total === 1 ? '' : 's'}`),
      pc.green(`${passed} passed`),
      failed > 0 ? pc.red(`${failed} failed`) : pc.dim('0 failed'),
      errors > 0 ? pc.red(`${errors} error${errors === 1 ? '' : 's'}`) : pc.dim('0 errors'),
      warnings > 0
        ? pc.yellow(`${warnings} warning${warnings === 1 ? '' : 's'}`)
        : pc.dim('0 warnings'),
      unassigned > 0 ? pc.yellow(`${unassigned} unassigned`) : pc.dim('0 unassigned'),
    ].join(' · '),
  );
  lines.push('');

  return lines.join('\n');
}

/**
 * Formats a CLI report for human-readable terminal display.
 */
export function formatPrettyReport(report: CliReport): string {
  if (report.mode === 'url') {
    return formatSingleUrlReport(report);
  }
  return formatMultiUrlReport(report);
}

/**
 * Formats a CLI report as structured JSON for CI/CD pipelines.
 */
export function formatJsonReport(report: CliReport): string {
  const payload = {
    target: report.target,
    mode: report.mode,
    strict: report.strict,
    ...(report.configPath ? { configPath: report.configPath } : {}),
    summary: report.summary,
    results: report.entries.map(({ location, label, result }) => ({
      location,
      ...(label ? { label } : {}),
      url: result.url,
      valid: result.valid,
      ok: report.strict
        ? result.errorCount === 0 && result.warningCount === 0
        : result.errorCount === 0,
      ga4: result.ga4,
      utms: result.utms,
      issues: result.issues,
      errorCount: result.errorCount,
      warningCount: result.warningCount,
      fixedUrl: result.fixedUrl,
      fixesApplied: result.fixesApplied,
    })),
  };

  return `${JSON.stringify(payload, null, 2)}\n`;
}
