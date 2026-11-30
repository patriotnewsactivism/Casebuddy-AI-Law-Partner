/**
 * firmDirectory — one switchboard for the whole firm.
 *
 * Attorneys, operations staff, and paralegals are defined separately in
 * personas.ts because their chat surfaces differ. The phone system only needs
 * one shape, so this module normalizes them into FirmMember with a desk
 * extension and a live voice line.
 */

import { OPERATIONAL_AGENTS, LEGAL_SPECIALISTS, PARALEGALS } from './personas';
import { getVoiceProfile } from './voiceProfiles';

export type FirmDepartment = 'attorney' | 'operations' | 'paralegal';

export interface FirmMember {
  id: string;
  name: string;
  title: string;
  department: FirmDepartment;
  emoji: string;
  colorClass: string;
  bgClass: string;
  borderClass: string;
  /** Desk extension, dialable from the firm phone. */
  extension: string;
  /** Practice area (attorneys) or role (operations). */
  discipline: string;
  /** Supervising attorney, for paralegals. */
  supervisorName?: string;
  voiceLabel: string;
  route?: string;
}

const extension = (base: number, index: number): string => String(base + index);

export const FIRM_DIRECTORY: FirmMember[] = [
  ...LEGAL_SPECIALISTS.map((s, i) => ({
    id: s.id,
    name: s.name,
    title: s.title,
    department: 'attorney' as const,
    emoji: s.emoji,
    colorClass: s.colorClass,
    bgClass: s.bgClass,
    borderClass: s.borderClass,
    extension: extension(101, i),
    discipline: s.practiceArea,
    voiceLabel: getVoiceProfile(s.id)?.voiceLabel ?? 'Voice line',
  })),
  ...OPERATIONAL_AGENTS.map((a, i) => ({
    id: a.id,
    name: a.name,
    title: a.title,
    department: 'operations' as const,
    emoji: a.emoji,
    colorClass: a.colorClass,
    bgClass: a.bgClass,
    borderClass: a.borderClass,
    extension: extension(201, i),
    discipline: a.role,
    voiceLabel: getVoiceProfile(a.id)?.voiceLabel ?? 'Voice line',
    route: a.route,
  })),
  ...PARALEGALS.map((p, i) => ({
    id: p.id,
    name: p.name,
    title: p.title,
    department: 'paralegal' as const,
    emoji: p.emoji,
    colorClass: p.colorClass,
    bgClass: p.bgClass,
    borderClass: p.borderClass,
    extension: extension(301, i),
    discipline: p.specialty,
    supervisorName: p.supervisorName,
    voiceLabel: getVoiceProfile(p.id)?.voiceLabel ?? 'Voice line',
  })),
];

export const getFirmMember = (id: string): FirmMember | undefined =>
  FIRM_DIRECTORY.find(m => m.id === id);

export const FIRM_DEPARTMENTS: { id: FirmDepartment; label: string; blurb: string }[] = [
  { id: 'attorney', label: 'Attorneys', blurb: 'Licensed-practice specialists — call for strategy, filings, and case decisions.' },
  { id: 'operations', label: 'Operations', blurb: 'Intake, research, drafting, deadlines, filing, and client relations.' },
  { id: 'paralegal', label: 'Paralegals', blurb: 'Two support staff on every attorney’s desk.' },
];

/**
 * Resolve a dialed string to a single firm member. Accepts an extension
 * ("101"), a full name ("Rosa Martinez"), or a first name when unambiguous.
 */
export function findFirmMemberByDial(query: string): FirmMember | undefined {
  const q = query.trim().toLowerCase();
  if (!q) return undefined;

  const byExtension = FIRM_DIRECTORY.find(m => m.extension === q);
  if (byExtension) return byExtension;

  const exact = FIRM_DIRECTORY.find(m => m.name.toLowerCase() === q);
  if (exact) return exact;

  const matches = FIRM_DIRECTORY.filter(m => m.name.toLowerCase().includes(q));
  return matches.length === 1 ? matches[0] : undefined;
}
