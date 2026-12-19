#!/usr/bin/env node
/**
 * Read-only Row Level Security policy inventory.
 *
 * WHY THIS EXISTS
 * ---------------
 * The repository carries a large, mixed-naming migration history
 * (`0003_*.sql` … `0011_*.sql` alongside `20260824_*.sql` … `20260908_*.sql`).
 * Before any policy can be tightened, and before a security finding can be
 * closed, two questions have to be answered from the files themselves rather
 * than from memory:
 *
 *   1. Which `create policy` statements on tenant-scoped tables are open with a
 *      bare `using (true)` / `with check (true)` predicate?
 *   2. Does a later migration already re-tighten (via `alter policy`) or remove
 *      (via `drop policy`) any of them?
 *
 * It also positively asserts that the deliberately-open anonymous intake INSERT
 * path (added for public prospect submissions and preserved on purpose) is still
 * reachable. Closing that path would be a production regression, so it is
 * reported as a first-class result rather than as noise.
 *
 * SAFETY
 * ------
 * This script never touches a database and never writes a file. It is a report.
 * It exits 0 by default. `--strict` is opt-in and is the ONLY way it can fail a
 * run; promoting `--strict` into CI is a deliberate, separate decision that must
 * come after a green baseline and an actual remediation migration.
 *
 * USAGE
 * -----
 *   node scripts/check-rls-policies.mjs
 *   node scripts/check-rls-policies.mjs --strict
 *   node scripts/check-rls-policies.mjs --json
 *   node scripts/check-rls-policies.mjs --dir supabase/migrations
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const DEFAULT_DIR = 'supabase/migrations';

/** Tables that hold tenant (firm/matter) data and must never be world-readable. */
const TENANT_TABLES = new Set([
  'cases',
  'case_notes',
  'intake_cases',
  'intake_sessions',
  'intake_submissions',
  'agent_deadlines',
  'agent_research_flags',
  'agent_cron_logs',
  'agent_runs',
  'evidence_items',
  'evidence_events',
  'discovery_requests',
  'billing_invoices',
  'client_contacts',
]);

/** Prefix families treated as tenant-scoped when a table is not explicitly listed. */
const TENANT_PREFIXES = [
  'case_',
  'intake_',
  'agent_',
  'evidence_',
  'matter_',
  'billing_',
  'client_',
  'witness_',
  'trial_',
  'pipeline_',
  'foia_',
];

const ROLES = 'anon|authenticated|public|service_role|postgres|dashboard_user';
const ROLE_RE = new RegExp(`\\bto\\s+((?:${ROLES})(?:\\s*,\\s*(?:${ROLES}))*)`, 'i');
const COMMAND_RE = /\bfor\s+(select|insert|update|delete|all)\b/i;

/** Strip `-- line` and `/* block *​/` comments without disturbing string literals. */
function stripSqlComments(sql) {
  let out = '';
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inBlock = false;

  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inBlock) {
      if (ch === '*' && next === '/') {
        inBlock = false;
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }

    if (inSingle) {
      out += ch;
      if (ch === "'" && next !== "'") inSingle = false;
      else if (ch === "'" && next === "'") { out += next; i += 2; continue; }
      i += 1;
      continue;
    }

    if (inDouble) {
      out += ch;
      if (ch === '"') inDouble = false;
      i += 1;
      continue;
    }

    if (ch === "'") { inSingle = true; out += ch; i += 1; continue; }
    if (ch === '"') { inDouble = true; out += ch; i += 1; continue; }
    if (ch === '-' && next === '-') { while (i < sql.length && sql[i] !== '\n') i += 1; continue; }
    if (ch === '/' && next === '*') { inBlock = true; i += 2; continue; }

    out += ch;
    i += 1;
  }

  return out;
}

/** Balanced-paren extraction of `keyword ( ... )` starting at the opening paren. */
function extractClause(tail, keyword) {
  const re = new RegExp(`\\b${keyword}\\s*\\(`, 'i');
  const match = re.exec(tail);
  if (!match) return null;

  let i = match.index + match[0].length;
  let depth = 1;
  const start = i;
  while (i < tail.length && depth > 0) {
    const ch = tail[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    i += 1;
  }
  return tail.slice(start, i - 1).replace(/\s+/g, ' ').trim();
}

function isUnrestricted(expression) {
  if (!expression) return false;
  const normalized = expression.toLowerCase().replace(/\s+/g, '');
  return normalized === 'true' || normalized === '(true)' || normalized === '1=1';
}

function normalizeTableName(raw) {
  return String(raw || '')
    .trim()
    .replace(/^(public|auth|storage)\s*\.\s*/i, '')
    .replace(/"/g, '')
    .trim();
}

function isTenantTable(table) {
  if (!table) return false;
  if (TENANT_TABLES.has(table)) return true;
  return TENANT_PREFIXES.some(prefix => table.startsWith(prefix));
}

/** Extract every policy DDL statement from one migration body. */
function extractStatements(sql, file) {
  const cleaned = stripSqlComments(sql).replace(/\s+/g, ' ');
  const statements = [];

  const pattern = /\b(create|alter|drop)\s+policy\s+(?:if\s+not\s+exists\s+)?("[^"]+"|[\w$]+)\s+on\s+([\w."]+)((?:[^;]|;(?!\s*(?:create|alter|drop)\s+policy))*)/gi;

  let match;
  while ((match = pattern.exec(cleaned)) !== null) {
    const action = match[1].toLowerCase();
    const name = match[2].replace(/"/g, '');
    const table = normalizeTableName(match[3]);
    const tail = match[4] || '';

    const commandMatch = COMMAND_RE.exec(tail);
    const roleMatch = ROLE_RE.exec(tail);
    const usingClause = extractClause(tail, 'using');
    const withCheckClause = extractClause(tail, 'with\\s+check');

    statements.push({
      file,
      action,
      policy: name,
      table,
      tenantScoped: isTenantTable(table),
      command: commandMatch ? commandMatch[1].toLowerCase() : null,
      roles: roleMatch
        ? roleMatch[1].toLowerCase().split(/\s*,\s*/).map(r => r.trim()).filter(Boolean)
        : [],
      using: usingClause,
      withCheck: withCheckClause,
      openRead: usingClause ? isUnrestricted(usingClause) : null,
      openWrite: withCheckClause ? isUnrestricted(withCheckClause) : null,
    });
  }

  return statements;
}

function collectMigrationFiles(dir) {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  return readdirSync(dir)
    .filter(entry => entry.toLowerCase().endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b))
    .map(entry => path.join(dir, entry));
}

function inspect(dir) {
  const files = collectMigrationFiles(dir);
  const statements = [];
  const unreadable = [];

  for (const file of files) {
    let sql;
    try {
      sql = readFileSync(file, 'utf8');
    } catch (error) {
      unreadable.push({ file, error: String((error && error.message) || error) });
      continue;
    }
    statements.push(...extractStatements(sql, path.relative(process.cwd(), file)));
  }

  // Supersede map: a later `alter policy` / `drop policy` changes the effective
  // state of an earlier `create policy`. Reporting it prevents duplicate or
  // conflicting remediation migrations.
  const superseded = new Map();
  for (const statement of statements) {
    if (statement.action === 'create') continue;
    superseded.set(`${statement.table}::${statement.policy}`, statement);
  }

  const openTenantPolicies = statements.filter(
    s => s.action === 'create' && s.tenantScoped && (s.openRead === true || s.openWrite === true),
  );

  const intakeInsertPolicies = statements.filter(
    s => s.action === 'create'
      && s.table === 'intake_cases'
      && (s.command === 'insert' || s.command === 'all')
      && (s.roles.includes('anon') || s.roles.includes('public') || s.roles.length === 0),
  );

  const anonIntakeInsertOpen = intakeInsertPolicies.some(
    p => p.withCheck === null || isUnrestricted(p.withCheck),
  );

  return {
    directory: dir,
    migrationCount: files.length,
    resolvedOrder: files.map(f => path.relative(process.cwd(), f)),
    unreadable,
    policyStatements: statements,
    supersededByLaterMigration: [...superseded.entries()].map(([key, value]) => ({ key, by: value })),
    openTenantPolicies: openTenantPolicies.map(s => ({
      table: s.table,
      policy: s.policy,
      command: s.command,
      roles: s.roles,
      using: s.using,
      withCheck: s.withCheck,
      file: s.file,
      alreadyRemediated: superseded.has(`${s.table}::${s.policy}`),
    })),
    intakeInsertPolicies: intakeInsertPolicies.map(p => ({
      policy: p.policy,
      roles: p.roles,
      withCheck: p.withCheck,
      file: p.file,
    })),
    anonIntakeInsertOpen,
  };
}

function printReport(report) {
  const line = '-'.repeat(72);
  console.log(line);
  console.log('CaseBuddy RLS policy inventory (read-only report)');
  console.log(line);
  console.log(`directory      : ${report.directory}`);
  console.log(`migrations     : ${report.migrationCount}`);
  console.log(`policy DDL     : ${report.policyStatements.length}`);

  if (report.migrationCount === 0) {
    console.log('\nWARNING: no .sql migrations found. Migration history could not be verified.');
  }

  if (report.resolvedOrder.length) {
    console.log('\nResolved application order:');
    report.resolvedOrder.forEach((file, index) => {
      console.log(`  ${String(index + 1).padStart(2, '0')}. ${file}`);
    });
  }

  if (report.unreadable.length) {
    console.log('\nUnreadable files:');
    for (const entry of report.unreadable) console.log(`  ${entry.file}: ${entry.error}`);
  }

  console.log(`\nOpen (bare-true) tenant-scoped policies: ${report.openTenantPolicies.length}`);
  for (const policy of report.openTenantPolicies) {
    console.log(
      `  ${policy.table}.${policy.policy}`
      + ` [${policy.command || 'unknown'}]`
      + ` roles=${policy.roles.length ? policy.roles.join(',') : 'PUBLIC'}`
      + ` from=${policy.file}`
      + (policy.alreadyRemediated ? ' (already altered/dropped later)' : ''),
    );
  }

  console.log('\nAnonymous intake INSERT path (must stay reachable):');
  if (!report.intakeInsertPolicies.length) {
    console.log('  NOT FOUND — verify this is intentional; public prospect intake depends on it.');
  } else {
    for (const policy of report.intakeInsertPolicies) {
      console.log(`  ${policy.policy} roles=${policy.roles.length ? policy.roles.join(',') : 'PUBLIC'} from=${policy.file}`);
    }
  }
  console.log(`  anon intake INSERT open: ${report.anonIntakeInsertOpen ? 'YES' : 'NO'}`);

  if (report.supersededByLaterMigration.length) {
    console.log(`\nPolicies later altered/dropped: ${report.supersededByLaterMigration.length}`);
    for (const entry of report.supersededByLaterMigration) {
      console.log(`  ${entry.key} -> ${entry.by.action} in ${entry.by.file}`);
    }
  }

  console.log(line);
  console.log('Reporting only. Re-run with --strict to make open tenant policies fail the run.');
  console.log(line);
}

const argv = process.argv.slice(2);
const strict = argv.includes('--strict');
const json = argv.includes('--json');
const dirFlagIndex = argv.indexOf('--dir');
const dir = dirFlagIndex >= 0 && argv[dirFlagIndex + 1] ? argv[dirFlagIndex + 1] : DEFAULT_DIR;

const report = inspect(path.resolve(dir));

if (json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  printReport(report);
}

if (strict && report.openTenantPolicies.some(policy => !policy.alreadyRemediated)) {
  process.exitCode = 1;
}
