export const BMC_EXPORT_HEADER = [
  'Year',
  'Club Ref',
  'BMC Ref',
  'Title',
  'Forenames',
  'Surname',
  'Dob',
  'Address 1',
  'Address 2',
  'Address 3',
  'Town',
  'County',
  'Postcode',
  'Email',
  'Home Tel.',
  'Mobile Tel.',
  'Membership Title',
  'Membership Type',
  'Contact Type',
  'Member Status',
] as const;

export type BmcExportRow = Record<(typeof BMC_EXPORT_HEADER)[number], string>;

export const DEFAULT_BMC_YEAR = '2027';

export interface BmcRowWarning {
  memberName: string;
  missingFields: string[];
}

export interface BmcSyncStats {
  totalSubmissions: number;
  uniqueFormMembers: number;
  duplicatesResolved: number;
  skippedRowsCount: number;
  existingRecordsCount: number;
  existingMatchedCount: number;
  newMembersCount: number;
  totalOutputRows: number;
  newMembers: BmcExportRow[];
  warnings: BmcRowWarning[];
}

interface ParsedFormMember {
  timestamp: string;
  forenames: string;
  surname: string;
  dob: string;
  address1: string;
  town: string;
  postcode: string;
  email: string;
  phone: string;
  membershipType: 'Student' | 'Individual';
}

/**
 * Normalizes any common date string to ISO YYYY-MM-DD.
 */
export function parseDob(dobStr?: string | null): string {
  if (!dobStr) return '';
  const s = dobStr.trim().replace(/\.+$/, '');

  // Strip ordinal suffixes ("1st", "2nd", "3rd", "6th") and "of" (e.g. "6th of april 2007" -> "6 april 2007")
  const sClean = s
    .replace(/(\d+)\s*(?:st|nd|rd|th)\b/gi, '$1')
    .replace(/\bof\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // 1. ISO format: YYYY-MM-DD or YYYY.M.D or YYYY/M/D
  const isoMatch = sClean.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (isoMatch) {
    const y = parseInt(isoMatch[1], 10);
    const m = parseInt(isoMatch[2], 10);
    const d = parseInt(isoMatch[3], 10);
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  // 2. DD/MM/YYYY or DD.MM.YYYY or DD-MM-YYYY
  const dmyMatch = sClean.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmyMatch) {
    const d = parseInt(dmyMatch[1], 10);
    const m = parseInt(dmyMatch[2], 10);
    const y = parseInt(dmyMatch[3], 10);
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  // 3. DD/MM/YY or DD.MM.YY
  const shortMatch = sClean.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2})$/);
  if (shortMatch) {
    const d = parseInt(shortMatch[1], 10);
    const m = parseInt(shortMatch[2], 10);
    const yy = parseInt(shortMatch[3], 10);
    const y = yy <= 30 ? 2000 + yy : 1900 + yy;
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  // 4. Word-based month formats (e.g. "30 October 2006", "15 Jan 2004", "6th of april 2007")
  const parsed = Date.parse(sClean);
  if (!isNaN(parsed)) {
    const d = new Date(parsed);
    const y = d.getFullYear();
    const m = d.getMonth() + 1;
    const date = d.getDate();
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(date).padStart(2, '0')}`;
  }

  return s;
}

/**
 * Sanitizes phone numbers, removes leading trunk 0s after country codes, and rejects invalid/scientific-notation text.
 */
export function cleanPhoneNumber(raw?: string | null): string {
  if (!raw) return '';
  const s = raw.trim();

  // Reject Excel scientific notation (e.g. "03.85959E+11") or strings with no digits
  if (/\d+(?:\.\d+)?[eE][+-]?\d+/.test(s) || !/\d/.test(s)) return '';

  let cleaned = s.replace(/[^0-9+ ]/g, '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';

  if (cleaned.startsWith('00')) {
    cleaned = '+' + cleaned.slice(2).trimStart();
  }

  const digitsOnly = cleaned.replace(/\D/g, '');
  if (digitsOnly.length < 7) return '';

  // Normalize UK numbers to '+44 7...' (or '+44 <area>...') without trunk '0'
  if (
    cleaned.startsWith('+44') ||
    (!cleaned.startsWith('+') && digitsOnly.startsWith('44') && (digitsOnly.length === 12 || digitsOnly.length === 13))
  ) {
    let rest = digitsOnly.slice(2);
    if (rest.startsWith('0')) {
      rest = rest.slice(1);
    }
    return `+44 ${rest}`;
  }

  if (cleaned.startsWith('0') && digitsOnly.length === 11 && '7123'.includes(digitsOnly[1])) {
    return `+44 ${digitsOnly.slice(1)}`;
  }

  if (cleaned.startsWith('7') && digitsOnly.length === 10) {
    return `+44 ${digitsOnly}`;
  }

  if (cleaned.startsWith('+')) {
    const intlZeroMatch = cleaned.replace(/\s+/g, '').match(/^\+(33|34|39|40|41|43|49|31|32)0(\d{8,11})$/);
    if (intlZeroMatch) {
      return `+${intlZeroMatch[1]} ${intlZeroMatch[2]}`;
    }
    return cleaned;
  }

  return cleaned;
}

function parseTimestampMs(ts?: string | null): number {
  if (!ts) return 0;
  const s = ts.trim();
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
  if (m) {
    return Date.UTC(
      parseInt(m[3], 10),
      parseInt(m[2], 10) - 1,
      parseInt(m[1], 10),
      parseInt(m[4] || '0', 10),
      parseInt(m[5] || '0', 10),
      parseInt(m[6] || '0', 10)
    );
  }
  const parsed = Date.parse(s);
  return isNaN(parsed) ? 0 : parsed;
}

/**
 * Formats name into proper case, preserving hyphens and multi-word names.
 */
export function cleanNameString(raw?: string | null): string {
  if (!raw) return '';
  const parts = raw.trim().split(/\s+/);
  const cleaned = parts.map(p => {
    if (p.includes('-')) {
      return p
        .split('-')
        .map(w => (w === w.toUpperCase() || w === w.toLowerCase() ? capitalizeWord(w) : w))
        .join('-');
    }
    if (p === p.toUpperCase() || p === p.toLowerCase()) {
      return capitalizeWord(p);
    }
    return p;
  });
  return cleaned.join(' ');
}

function capitalizeWord(w: string): string {
  if (!w) return '';
  return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
}

/**
 * Formats UK postcode with uppercase and standard 1-space separator.
 */
export function formatUkPostcode(pc?: string | null): string {
  if (!pc) return '';
  const s = pc.replace(/\(.*?\)/g, '').trim().toUpperCase();
  const sClean = s.replace(/\s+/g, '');

  if (sClean.length >= 5 && /^[A-Z]{1,2}[0-9][A-Z0-9]?[0-9][A-Z]{2}$/.test(sClean)) {
    return `${sClean.slice(0, -3)} ${sClean.slice(-3)}`;
  }

  return s;
}

/**
 * Maps form membership selection to BMC membership type ('Student' or 'Individual').
 */
export function mapBmcMembershipType(raw?: string | null): 'Student' | 'Individual' {
  const s = (raw || '').trim().toLowerCase();
  if (/associate|individual|external|alumni|non-student/.test(s)) {
    return 'Individual';
  }
  return 'Student';
}

export function normalizePersonKey(first: string, last: string): string {
  return `${first.trim()} ${last.trim()}`.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Parses raw CSV text handling quotes and multi-line fields.
 */
export function parseCsvRows(csvText: string): Record<string, string>[] {
  const normalized = csvText.replace(/^\uFEFF/, '');
  if (!normalized.trim()) return [];
  const lines = normalized.split(/\r?\n/);

  const splitLine = (line: string): string[] => {
    if (!line) return [];
    const regex = /(?:^|,)(?:"([^"]*(?:""[^"]*)*)"|([^",]*))/g;
    const cols: string[] = [];
    let match;
    while ((match = regex.exec(line)) !== null) {
      const val = match[1] !== undefined ? match[1].replace(/""/g, '"') : match[2];
      cols.push((val || '').trim());
      if (match.index === regex.lastIndex) {
        if (regex.lastIndex >= line.length) break;
        regex.lastIndex++;
      }
    }
    return cols;
  };

  const rawHeaders = splitLine(lines[0]);
  const headers = rawHeaders.map(h => h.trim());
  const rows: Record<string, string>[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = splitLine(line);
    const row: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      row[headers[j]] = cols[j] || '';
    }
    rows.push(row);
  }

  return rows;
}

function findColumnValue(row: Record<string, string>, keywords: string[], exclude: string[] = []): string {
  for (const kw of keywords) {
    const kwLower = kw.toLowerCase();
    for (const [col, val] of Object.entries(row)) {
      const c = col.toLowerCase().trim();
      if (exclude.some(ex => c.includes(ex))) continue;
      if (c.includes(kwLower)) return val.trim();
    }
  }
  return '';
}

function collectRowWarnings(rows: BmcExportRow[]): BmcRowWarning[] {
  const warnings: BmcRowWarning[] = [];
  for (const row of rows) {
    const missingFields: string[] = [];
    if (!row.Dob) missingFields.push('Dob');
    if (!row.Postcode) missingFields.push('Postcode');
    if (!row.Email) missingFields.push('Email');
    if (!row['Mobile Tel.']) missingFields.push('Mobile Tel.');
    if (missingFields.length > 0) {
      const memberName = [row.Forenames, row.Surname].filter(Boolean).join(' ') || 'Unknown';
      warnings.push({ memberName, missingFields });
    }
  }
  return warnings;
}

/**
 * Converts Google Form insurance responses CSV (and optional existing BMC export CSV)
 * into the 20-column BMC club portal format along with summary stats and warnings.
 */
export function convertBmcFormToExport(
  formCsvText: string,
  existingExportCsvText?: string,
  options: { year?: string; newOnly?: boolean } = {}
): { rows: BmcExportRow[]; stats: BmcSyncStats } {
  const year = (options.year || '').trim() || DEFAULT_BMC_YEAR;
  const newOnly = Boolean(options.newOnly);

  const formRows = parseCsvRows(formCsvText);
  if (formRows.length === 0) {
    throw new Error('No rows found in form responses CSV');
  }

  const existingRows = existingExportCsvText ? parseCsvRows(existingExportCsvText) : [];

  // Deduplicate form members
  const formMembers = new Map<string, ParsedFormMember>();
  let duplicateCount = 0;
  let skippedRowsCount = 0;

  for (const r of formRows) {
    const forename = findColumnValue(r, ['forename', 'first name']);
    const surname = findColumnValue(r, ['surname', 'last name']);
    if (!forename && !surname) {
      skippedRowsCount++;
      continue;
    }

    const key = normalizePersonKey(forename, surname);
    const email = findColumnValue(r, ['email address', 'email']).toLowerCase();
    const dob = parseDob(findColumnValue(r, ['date of birth', 'dob']));
    const address1 = findColumnValue(r, ['address line 1', 'address 1', 'address'], ['email', 'town', 'city', 'postcode']);
    const town = cleanNameString(findColumnValue(r, ['town/city', 'city', 'town'], ['postcode', 'address']));
    const postcode = formatUkPostcode(findColumnValue(r, ['postcode', 'postal']));
    const phone = cleanPhoneNumber(findColumnValue(r, ['mobile number', 'mobile', 'phone']));
    const memType = mapBmcMembershipType(findColumnValue(r, ['membership type', 'membership']));
    const timestamp = findColumnValue(r, ['timestamp']);

    const cleanedFn = cleanNameString(forename);
    const cleanedSn = cleanNameString(surname);

    const prev = formMembers.get(key);
    if (prev) {
      duplicateCount++;
      if (!prev.phone && phone) prev.phone = phone;
      if (email.endsWith('@kcl.ac.uk') && !prev.email.endsWith('@kcl.ac.uk')) prev.email = email;
      if (dob && !prev.dob) prev.dob = dob;
      if (postcode && !prev.postcode) prev.postcode = postcode;
      if (parseTimestampMs(timestamp) >= parseTimestampMs(prev.timestamp || '')) {
        prev.timestamp = timestamp;
        if (address1) prev.address1 = address1;
        if (town) prev.town = town;
        if (memType !== 'Student') prev.membershipType = memType;
        if (phone) prev.phone = phone;
      }
    } else {
      formMembers.set(key, {
        timestamp,
        forenames: cleanedFn,
        surname: cleanedSn,
        dob,
        address1,
        town,
        postcode,
        email,
        phone,
        membershipType: memType,
      });
    }
  }

  const outputRows: BmcExportRow[] = [];
  const seenKeys = new Set<string>();
  let newMembersCount = 0;
  let existingMatchedCount = 0;
  const newMembersList: BmcExportRow[] = [];

  // 1. Preserve existing rows in their exact original order
  for (const exp of existingRows) {
    const key = normalizePersonKey(exp['Forenames'] || '', exp['Surname'] || '');
    seenKeys.add(key);

    const fm = formMembers.get(key);
    let row: BmcExportRow;
    if (fm) {
      existingMatchedCount++;
      const cleanedOldPhone = cleanPhoneNumber(exp['Mobile Tel.'] || '');
      const cleanedFormPhone = cleanPhoneNumber(fm.phone);
      const phoneToUse = cleanedFormPhone || cleanedOldPhone;

      row = {
        Year: exp['Year'] || year,
        'Club Ref': exp['Club Ref'] || '',
        'BMC Ref': exp['BMC Ref'] || '',
        Title: exp['Title'] || '',
        Forenames: cleanNameString(exp['Forenames']) || fm.forenames,
        Surname: cleanNameString(exp['Surname']) || fm.surname,
        Dob: parseDob(exp['Dob']) || fm.dob,
        'Address 1': exp['Address 1'] || fm.address1,
        'Address 2': exp['Address 2'] || '',
        'Address 3': exp['Address 3'] || '',
        Town: cleanNameString(exp['Town']) || fm.town,
        County: exp['County'] || '',
        Postcode: formatUkPostcode(exp['Postcode']) || fm.postcode,
        Email: exp['Email'] || fm.email,
        'Home Tel.': cleanPhoneNumber(exp['Home Tel.'] || ''),
        'Mobile Tel.': phoneToUse,
        'Membership Title': exp['Membership Title'] || '',
        'Membership Type': exp['Membership Type'] || fm.membershipType,
        'Contact Type': exp['Contact Type'] || '',
        'Member Status': exp['Member Status'] || '',
      };
    } else {
      row = {
        Year: exp['Year'] || year,
        'Club Ref': exp['Club Ref'] || '',
        'BMC Ref': exp['BMC Ref'] || '',
        Title: exp['Title'] || '',
        Forenames: cleanNameString(exp['Forenames'] || ''),
        Surname: cleanNameString(exp['Surname'] || ''),
        Dob: parseDob(exp['Dob'] || ''),
        'Address 1': exp['Address 1'] || '',
        'Address 2': exp['Address 2'] || '',
        'Address 3': exp['Address 3'] || '',
        Town: cleanNameString(exp['Town'] || ''),
        County: exp['County'] || '',
        Postcode: formatUkPostcode(exp['Postcode'] || ''),
        Email: exp['Email'] || '',
        'Home Tel.': cleanPhoneNumber(exp['Home Tel.'] || ''),
        'Mobile Tel.': cleanPhoneNumber(exp['Mobile Tel.'] || ''),
        'Membership Title': exp['Membership Title'] || '',
        'Membership Type': exp['Membership Type'] || 'Student',
        'Contact Type': exp['Contact Type'] || '',
        'Member Status': exp['Member Status'] || '',
      };
    }

    if (!newOnly) {
      outputRows.push(row);
    }
  }

  // 2. Append new members
  for (const [key, fm] of formMembers.entries()) {
    if (!seenKeys.has(key)) {
      newMembersCount++;
      const row: BmcExportRow = {
        Year: year,
        'Club Ref': '',
        'BMC Ref': '',
        Title: '',
        Forenames: fm.forenames,
        Surname: fm.surname,
        Dob: fm.dob,
        'Address 1': fm.address1,
        'Address 2': '',
        'Address 3': '',
        Town: fm.town,
        County: '',
        Postcode: fm.postcode,
        Email: fm.email,
        'Home Tel.': '',
        'Mobile Tel.': fm.phone,
        'Membership Title': '',
        'Membership Type': fm.membershipType,
        'Contact Type': '',
        'Member Status': '',
      };
      outputRows.push(row);
      newMembersList.push(row);
    }
  }

  const stats: BmcSyncStats = {
    totalSubmissions: formRows.length,
    uniqueFormMembers: formMembers.size,
    duplicatesResolved: duplicateCount,
    skippedRowsCount,
    existingRecordsCount: existingRows.length,
    existingMatchedCount,
    newMembersCount,
    totalOutputRows: outputRows.length,
    newMembers: newMembersList,
    warnings: collectRowWarnings(outputRows),
  };

  return { rows: outputRows, stats };
}

/**
 * Serializes rows into RFC 4180 CSV text.
 */
export function serializeBmcExportCsv(rows: BmcExportRow[]): string {
  const escapeCell = (val: string) => {
    if (!val) return '';
    if (val.includes(',') || val.includes('"') || val.includes('\n')) {
      return `"${val.replace(/"/g, '""')}"`;
    }
    return val;
  };

  const headerLine = BMC_EXPORT_HEADER.join(',');
  const rowLines = rows.map(r => BMC_EXPORT_HEADER.map(h => escapeCell(r[h] || '')).join(','));
  return [headerLine, ...rowLines].join('\n') + '\n';
}
