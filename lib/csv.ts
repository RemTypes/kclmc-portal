/**
 * Canonical RFC 4180 CSV parser and formula-safe serializer.
 *
 * - Strips leading UTF-8 BOM (\uFEFF).
 * - Preserves embedded newlines (\r\n or \n) and escaped quotes ("") inside quoted fields.
 * - Neutralizes spreadsheet formula injection prefixes (=, +, -, @, \t, \r).
 */

export interface SanitizeCsvFormulaOptions {
  /**
   * When true, permits international phone numbers such as "+44 7700900101"
   * while still neutralizing formula expressions like "+cmd|' /C calc'!A0".
   */
  allowPlusPhone?: boolean;
}

export interface EscapeCsvCellOptions extends SanitizeCsvFormulaOptions {
  /** When true, applies formula-injection neutralization before quoting. */
  sanitizeFormula?: boolean;
}

const SAFE_INTL_PHONE_RE = /^\+\d[\d\s()-]{6,20}$/;

/**
 * Parses raw RFC 4180 CSV text into a 2D array of field strings.
 */
export function parseCsvMatrix(csvText: string): string[][] {
  if (!csvText) return [];
  const clean = csvText.startsWith('\uFEFF') ? csvText.slice(1) : csvText;
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;
  let i = 0;

  while (i < clean.length) {
    const char = clean[i];

    if (inQuotes) {
      if (char === '"') {
        if (i + 1 < clean.length && clean[i + 1] === '"') {
          currentField += '"';
          i += 2;
        } else {
          inQuotes = false;
          i++;
        }
      } else {
        currentField += char;
        i++;
      }
    } else {
      if (char === '"') {
        inQuotes = true;
        i++;
      } else if (char === ',') {
        currentRow.push(currentField);
        currentField = '';
        i++;
      } else if (char === '\r') {
        if (i + 1 < clean.length && clean[i + 1] === '\n') {
          i++;
        }
        currentRow.push(currentField);
        currentField = '';
        if (currentRow.length > 1 || (currentRow.length === 1 && currentRow[0].trim() !== '')) {
          rows.push(currentRow);
        }
        currentRow = [];
        i++;
      } else if (char === '\n') {
        currentRow.push(currentField);
        currentField = '';
        if (currentRow.length > 1 || (currentRow.length === 1 && currentRow[0].trim() !== '')) {
          rows.push(currentRow);
        }
        currentRow = [];
        i++;
      } else {
        currentField += char;
        i++;
      }
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    if (currentRow.length > 1 || (currentRow.length === 1 && currentRow[0].trim() !== '')) {
      rows.push(currentRow);
    }
  }

  return rows;
}

/**
 * Parses raw RFC 4180 CSV text into header-keyed record objects.
 */
export function parseCsvRecords(csvText: string): Record<string, string>[] {
  const matrix = parseCsvMatrix(csvText);
  if (matrix.length === 0) return [];

  const headers = matrix[0].map((h) => h.trim());
  const rows: Record<string, string>[] = [];

  for (let i = 1; i < matrix.length; i++) {
    const cols = matrix[i];
    if (cols.every((c) => !c.trim())) continue;
    const row: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      row[headers[j]] = (cols[j] ?? '').trim();
    }
    rows.push(row);
  }

  return rows;
}

/**
 * Neutralizes CSV formula-injection (DDE) prefixes for spreadsheet safety.
 */
export function sanitizeCsvFormula(
  val: string,
  options: SanitizeCsvFormulaOptions = {}
): string {
  if (!val) return '';
  if (options.allowPlusPhone && SAFE_INTL_PHONE_RE.test(val.trim())) {
    return val;
  }
  const trimmedLeading = val.replace(/^[\t\r]+/, '');
  if (/^[=+\-@\t\r]/.test(trimmedLeading) || /^[\t\r]/.test(val)) {
    return `'${val}`;
  }
  return val;
}

/**
 * Serializes a single CSV cell per RFC 4180 with optional formula-injection protection.
 */
export function escapeCsvCell(
  val: string,
  options: EscapeCsvCellOptions = {}
): string {
  if (!val) return '';
  const processed = options.sanitizeFormula ? sanitizeCsvFormula(val, options) : val;
  if (
    processed.includes(',') ||
    processed.includes('"') ||
    processed.includes('\n') ||
    processed.includes('\r')
  ) {
    return `"${processed.replace(/"/g, '""')}"`;
  }
  return processed;
}
