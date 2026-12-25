import { CLUB_CONFIG } from '@/config/club.config';

export interface KclsuMemberRecord {
  cardNumber: string; // KCL ID e.g. K1234567 or Associate ID e.g. ASSOC-2601
  name: string;       // Formatted name e.g. "Alex Honnold"
  rawPurchaser: string;
  tier: 'recreational' | 'social';
  productName: string;
  transactionId: string;
  purchaseDate: string;
  isAssociate?: boolean;
  email?: string | null;
  university?: string | null;
  suStatus?: 'verified' | 'awaiting_su' | 'revoked';
}

export function sanitizeCsvCell(val: string): string {
  if (!val) return '';
  let cleaned = val.trim();
  // Neutralize CSV formula injection characters (=, +, -, @) if at start of string
  if (/^[=+@-]/i.test(cleaned)) {
    cleaned = cleaned.replace(/^[=+@-]+/, '').trim();
  }
  return cleaned;
}

const PLACEHOLDER_TOKENS = new Set([
  '-',
  '--',
  '---',
  '.',
  '..',
  '?',
  '*',
  '#',
  'n/a',
  'na',
  'none',
  'unknown',
  'null',
  'undefined',
  'not provided',
]);

/**
 * Checks if a string is a placeholder or filler token used by SU systems when names are missing.
 */
export function isPlaceholderToken(str: string | null | undefined): boolean {
  if (!str) return true;
  const clean = str.trim().toLowerCase();
  return (
    clean.length === 0 ||
    /^[-_.*#?/\\]+$/.test(clean) ||
    PLACEHOLDER_TOKENS.has(clean)
  );
}

/**
 * Checks if a member name contains at least a valid first and last name.
 */
export function isCompleteFullName(name: string | null | undefined): boolean {
  if (!name || typeof name !== 'string') return false;
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(w => !isPlaceholderToken(w));
  return parts.length >= 2;
}

export function formatPurchaserName(raw: string): string {
  if (!raw) return '';
  const sanitized = sanitizeCsvCell(raw);
  // Handle formats like "SMITH, Jane", "DOE, John", "JANJIC, -"
  const clean = sanitized.replace(/^"|"$/g, '').trim();

  const formatPart = (str: string) =>
    str
      .toLowerCase()
      .split(/\s+/)
      .filter(w => !isPlaceholderToken(w))
      .map(w => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ')
      .trim();

  if (clean.includes(',')) {
    const [last, first] = clean.split(',').map(s => s.trim());
    const validFirst = !isPlaceholderToken(first);
    const validLast = !isPlaceholderToken(last);

    if (validFirst && validLast) {
      return `${formatPart(first)} ${formatPart(last)}`.trim();
    }
    if (validLast) {
      return formatPart(last);
    }
    if (validFirst) {
      return formatPart(first);
    }
  }
  return formatPart(clean);
}

export const INITIAL_KCLSU_ROSTER: KclsuMemberRecord[] = [
  {
    cardNumber: 'K26122068',
    name: 'Alex Honnold',
    rawPurchaser: 'HONNOLD, Alex',
    tier: 'social',
    productName: '[10166870] Climbing/Mountaineering Social Membership',
    transactionId: '31631002',
    purchaseDate: 'Wed 23 Sep 2026 17:55',
  },
  {
    cardNumber: 'K26019642',
    name: 'Lynn Hill',
    rawPurchaser: 'HILL, Lynn',
    tier: 'social',
    productName: '[10166870] Climbing/Mountaineering Social Membership',
    transactionId: '31630684',
    purchaseDate: 'Wed 23 Sep 2026 16:40',
  },
  {
    cardNumber: 'K26010174',
    name: 'Tommy Caldwell',
    rawPurchaser: 'CALDWELL, Tommy',
    tier: 'social',
    productName: '[10166870] Climbing/Mountaineering Social Membership',
    transactionId: '31628197',
    purchaseDate: 'Tue 22 Sep 2026 22:36',
  },
  {
    cardNumber: 'K26140856',
    name: 'Jimmy Chin',
    rawPurchaser: 'CHIN, Jimmy',
    tier: 'social',
    productName: '[10166870] Climbing/Mountaineering Social Membership',
    transactionId: '31624613',
    purchaseDate: 'Mon 21 Sep 2026 23:37',
  },
  {
    cardNumber: 'K25058734',
    name: 'Hazel Findlay',
    rawPurchaser: 'FINDLAY, Hazel',
    tier: 'social',
    productName: '[10166870] Climbing/Mountaineering Social Membership',
    transactionId: '31620366',
    purchaseDate: 'Mon 21 Sep 2026 14:58',
  },
  {
    cardNumber: 'K26140111',
    name: 'Adam Ondra',
    rawPurchaser: 'ONDRA, Adam',
    tier: 'social',
    productName: '[10166870] Climbing/Mountaineering Social Membership',
    transactionId: '31620176',
    purchaseDate: 'Mon 21 Sep 2026 14:43',
  },
  {
    cardNumber: 'K26083988',
    name: 'Beth Rodden',
    rawPurchaser: 'RODDEN, Beth',
    tier: 'social',
    productName: '[10166870] Climbing/Mountaineering Social Membership',
    transactionId: '31609375',
    purchaseDate: 'Sun 20 Sep 2026 16:07',
  },
  {
    cardNumber: 'K22047409',
    name: 'Nimsdai Purja',
    rawPurchaser: 'PURJA, Nimsdai',
    tier: 'social',
    productName: '[10166870] Climbing/Mountaineering Social Membership',
    transactionId: '31608073',
    purchaseDate: 'Sun 20 Sep 2026 12:25',
  },
  {
    cardNumber: 'K25101428',
    name: 'Janja Garnbret',
    rawPurchaser: 'GARNBRET, Janja',
    tier: 'social',
    productName: '[10166870] Climbing/Mountaineering Social Membership',
    transactionId: '31597733',
    purchaseDate: 'Thu 17 Sep 2026 23:29',
  },
  {
    cardNumber: 'K25005392',
    name: 'Chris Sharma',
    rawPurchaser: 'SHARMA, Chris',
    tier: 'recreational',
    productName: '[10002480] Climbing/Mountaineering Recreational Membership',
    transactionId: '31631791',
    purchaseDate: 'Wed 23 Sep 2026 21:14',
  },
  {
    cardNumber: 'K23021924',
    name: 'Junko Tabei',
    rawPurchaser: 'TABEI, Junko',
    tier: 'recreational',
    productName: '[10002480] Climbing/Mountaineering Recreational Membership',
    transactionId: '31631767',
    purchaseDate: 'Wed 23 Sep 2026 20:59',
  },
  {
    cardNumber: 'K26005807',
    name: 'Reinhold Messner',
    rawPurchaser: 'MESSNER, Reinhold',
    tier: 'recreational',
    productName: '[10002480] Climbing/Mountaineering Recreational Membership',
    transactionId: '31629878',
    purchaseDate: 'Wed 23 Sep 2026 14:24',
  },
  {
    cardNumber: 'K25054815',
    name: 'George Mallory',
    rawPurchaser: 'MALLORY, George',
    tier: 'recreational',
    productName: '[10002480] Climbing/Mountaineering Recreational Membership',
    transactionId: '31628828',
    purchaseDate: 'Wed 23 Sep 2026 08:54',
  },
  {
    cardNumber: 'K26016434',
    name: 'Conrad Anker',
    rawPurchaser: 'ANKER, Conrad',
    tier: 'recreational',
    productName: '[10002480] Climbing/Mountaineering Recreational Membership',
    transactionId: '31625065',
    purchaseDate: 'Tue 22 Sep 2026 07:26',
  },
  {
    cardNumber: 'K26066449',
    name: 'Sasha DiGiulian',
    rawPurchaser: 'DIGIULIAN, Sasha',
    tier: 'recreational',
    productName: '[10002480] Climbing/Mountaineering Recreational Membership',
    transactionId: '31624196',
    purchaseDate: 'Mon 21 Sep 2026 22:20',
  },
  {
    cardNumber: 'K25008223',
    name: 'Wolfgang Gullich',
    rawPurchaser: 'GULLICH, Wolfgang',
    tier: 'recreational',
    productName: '[10002480] Climbing/Mountaineering Recreational Membership',
    transactionId: '31610582',
    purchaseDate: 'Sun 20 Sep 2026 18:53',
  },
  {
    cardNumber: 'K23158797',
    name: 'Catherine Destivelle',
    rawPurchaser: 'DESTIVELLE, Catherine',
    tier: 'recreational',
    productName: '[10002480] Climbing/Mountaineering Recreational Membership',
    transactionId: '31599217',
    purchaseDate: 'Fri 18 Sep 2026 13:30',
  },
  {
    cardNumber: 'K23004731',
    name: 'Margo Hayes',
    rawPurchaser: 'HAYES, Margo',
    tier: 'recreational',
    productName: '[10002480] Climbing/Mountaineering Recreational Membership',
    transactionId: '31592767',
    purchaseDate: 'Wed 16 Sep 2026 07:31',
  },
  {
    cardNumber: 'K25074252',
    name: 'Ashima Shiraishi',
    rawPurchaser: 'SHIRAISHI, Ashima',
    tier: 'recreational',
    productName: '[10002480] Climbing/Mountaineering Recreational Membership',
    transactionId: '31591811',
    purchaseDate: 'Tue 15 Sep 2026 18:52',
  },
  {
    cardNumber: 'K25004642',
    name: 'Shauna Coxsey',
    rawPurchaser: 'COXSEY, Shauna',
    tier: 'recreational',
    productName: '[10002480] Climbing/Mountaineering Recreational Membership',
    transactionId: '31591709',
    purchaseDate: 'Tue 15 Sep 2026 18:06',
  },
  {
    cardNumber: 'K26107823',
    name: 'Alex Puccio',
    rawPurchaser: 'PUCCIO, Alex',
    tier: 'recreational',
    productName: '[10002480] Climbing/Mountaineering Recreational Membership',
    transactionId: '31591212',
    purchaseDate: 'Tue 15 Sep 2026 15:50',
  },
  {
    cardNumber: 'K26033971',
    name: 'Stefano Ghisolfi',
    rawPurchaser: 'GHISOLFI, Stefano',
    tier: 'recreational',
    productName: '[10002480] Climbing/Mountaineering Recreational Membership',
    transactionId: '31591117',
    purchaseDate: 'Tue 15 Sep 2026 15:11',
  },
  {
    cardNumber: 'K23166535',
    name: 'Brooke Raboutou',
    rawPurchaser: 'RABOUTOU, Brooke',
    tier: 'recreational',
    productName: '[10002480] Climbing/Mountaineering Recreational Membership',
    transactionId: '31590394',
    purchaseDate: 'Tue 15 Sep 2026 12:43',
  },
  {
    cardNumber: 'K25005467',
    name: 'Jakob Schubert',
    rawPurchaser: 'SCHUBERT, Jakob',
    tier: 'recreational',
    productName: '[10002480] Climbing/Mountaineering Recreational Membership',
    transactionId: '31578818',
    purchaseDate: 'Fri 04 Sep 2026 19:21',
  },
  {
    cardNumber: 'K25082359',
    name: 'Mina Leslie-Wujastyk',
    rawPurchaser: 'LESLIE-WUJASTYK, Mina',
    tier: 'recreational',
    productName: '[10002480] Climbing/Mountaineering Recreational Membership',
    transactionId: '31574792',
    purchaseDate: 'Tue 01 Sep 2026 17:41',
  },
  {
    cardNumber: 'K26142908',
    name: 'Ueli Steck',
    rawPurchaser: 'STECK, Ueli',
    tier: 'recreational',
    productName: '[10002480] Climbing/Mountaineering Recreational Membership',
    transactionId: '31561092',
    purchaseDate: 'Wed 05 Aug 2026 06:01',
  },
];

export function findMemberByCardNumber(cardNumber: string): KclsuMemberRecord | undefined {
  if (!cardNumber) return undefined;
  const normalized = cardNumber.trim().toUpperCase();
  return INITIAL_KCLSU_ROSTER.find(
    m => m.cardNumber.toUpperCase() === normalized
  );
}

/**
 * Checks whether a given product name represents an official membership or upgrade.
 * Distinguishes true memberships from trips (e.g. Portland Trip), gear drops, or event tickets.
 */
export function isMembershipProduct(productName: string): boolean {
  if (!productName) return false;
  const p = productName.toLowerCase();
  // Explicit membership product IDs
  if (
    p.includes(CLUB_CONFIG.kclsuProductIds.recreational) || // Recreational Membership
    p.includes(CLUB_CONFIG.kclsuProductIds.social) ||       // Social Membership
    p.includes(CLUB_CONFIG.kclsuProductIds.socToRecUpgrade) || // Soc to Rec Upgrade
    p.includes(CLUB_CONFIG.kclsuProductIds.associate)       // Associate Membership (Non-students)
  ) {
    return true;
  }
  // Keyword checks
  if (
    p.includes('membership') ||
    p.includes('soc to rec') ||
    p.includes('social to rec') ||
    p.includes('upgrade') ||
    p.includes('top-up') ||
    p.includes('top up')
  ) {
    return true;
  }
  return false;
}

/**
 * Checks whether a given product name or purchaser type denotes an Associate (non-student) membership.
 */
export function isAssociateMembership(productName: string, purchaserType?: string): boolean {
  const p = (productName || '').toLowerCase();
  const t = (purchaserType || '').toLowerCase();
  return (
    p.includes(CLUB_CONFIG.kclsuProductIds.associate) ||
    /associate|non-student|non-students|external|alumni|guest/i.test(p) ||
    /associate|non-student|non-students|external|alumni|guest/i.test(t)
  );
}

export function determineMemberTier(productName: string): 'recreational' | 'social' {
  const p = (productName || '').toLowerCase();

  // Explicit check for upgrade product ID or keywords, plus Recreational & Associate IDs:
  // e.g. [10188720] Climbing/Mountaineering Soc to Rec Membership Upgrade
  // e.g. [10002480] Recreational Membership
  // e.g. [10002490] Associate Membership (Non-students)
  if (
    p.includes(CLUB_CONFIG.kclsuProductIds.socToRecUpgrade) ||
    p.includes(CLUB_CONFIG.kclsuProductIds.recreational) ||
    p.includes(CLUB_CONFIG.kclsuProductIds.associate) ||
    p.includes('associate') ||
    p.includes('soc to rec') ||
    p.includes('social to rec') ||
    p.includes('social-recreational') ||
    p.includes('social recreational') ||
    p.includes('recreational') ||
    p.includes('upgrade') ||
    p.includes('top-up') ||
    p.includes('top up')
  ) {
    return 'recreational';
  }

  // Pure social membership
  if (p.includes('social') || p.includes(CLUB_CONFIG.kclsuProductIds.social)) {
    return 'social';
  }

  // Default fallback if contains rec
  if (p.includes('rec')) {
    return 'recreational';
  }

  return 'recreational';
}

/**
 * Survivor Rule: Determines higher membership tier between two candidates.
 * recreational strictly overrides social.
 */
export function getHigherTier(
  tierA?: string | null,
  tierB?: string | null
): 'recreational' | 'social' {
  if (tierA === 'recreational' || tierB === 'recreational') {
    return 'recreational';
  }
  return 'social';
}

/**
 * Parses a single CSV line while correctly handling quoted cells and escaped quotes.
 */
export function parseCsvRow(line: string): string[] {
  const regex = /(?:^|,)(?:"([^"]*(?:""[^"]*)*)"|([^",]*))/g;
  const cols: string[] = [];
  let match;
  while ((match = regex.exec(line)) !== null) {
    cols.push(match[1] !== undefined ? match[1].replace(/""/g, '"') : match[2] || '');
  }
  return cols;
}

/**
 * Generates the next sequential Associate ID (e.g. ASSOC-2601, ASSOC-2602).
 */
export function generateNextAssociateId(
  existingCardNumbers: string[],
  seasonPrefix: string = '26'
): string {
  const prefix = `ASSOC-${seasonPrefix}`;
  let maxNum = 0;

  for (const raw of existingCardNumbers) {
    if (!raw) continue;
    const clean = raw.trim().toUpperCase();
    if (clean.startsWith(prefix)) {
      const suffix = clean.slice(prefix.length).replace(/^[-_]/, '');
      if (/^\d+$/.test(suffix)) {
        const parsed = parseInt(suffix, 10);
        if (!Number.isNaN(parsed) && parsed > maxNum && parsed < 10000) {
          maxNum = parsed;
        }
      }
    }
  }

  const nextNum = maxNum + 1;
  return `${prefix}${String(nextNum).padStart(2, '0')}`;
}

/**
 * Parse raw CSV string into rows of columns, honoring quoted fields,
 * escaped double-quotes, multiline values, and stripping UTF-8 BOM.
 */
export function parseCsvRows(csvText: string): string[][] {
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

export function parseKclsuCsv(csvText: string): KclsuMemberRecord[] {
  const rows = parseCsvRows(csvText);
  const recordsMap = new Map<string, KclsuMemberRecord>();

  let headerIndex = -1;
  for (let i = 0; i < rows.length; i++) {
    const rowJoined = rows[i].map(c => c.toLowerCase()).join(',');
    if (rowJoined.includes('product_name') && (rowJoined.includes('card_number') || rowJoined.includes('purchaser'))) {
      headerIndex = i;
      break;
    }
  }

  if (headerIndex === -1) return [];

  // Parse header columns dynamically
  const headerCols = rows[headerIndex].map(c => c.trim().toLowerCase());
  const findCol = (candidates: string[]) => {
    // First pass: exact match
    const exact = headerCols.findIndex(h => candidates.some(cand => h === cand));
    if (exact !== -1) return exact;
    // Second pass: substring match, excluding ambiguous generic tokens ('name', 'id', 'type')
    return headerCols.findIndex(h =>
      candidates.some(cand => {
        if (cand === 'name' || cand === 'id' || cand === 'type') return false;
        return h.includes(cand);
      })
    );
  };

  const productIdx = findCol(['product_name', 'product name', 'product']);
  const txIdx = findCol(['transaction_id', 'transaction id', 'order_id', 'order id']);
  const purchaserIdx = findCol(['purchaser', 'purchaser_name', 'member_name', 'name']);
  const typeIdx = findCol(['purchaser_type', 'purchaser type', 'member_type', 'textbox6', 'type']);
  const cardIdx = findCol(['card_number', 'card number', 'student_id', 'card', 'id']);
  const emailIdx = findCol(['email', 'email_address', 'member_email']);
  const dateIdx = findCol(['purchase_date', 'purchase date', 'date']);

  const colProd = productIdx !== -1 ? productIdx : 0;
  const colTx = txIdx !== -1 ? txIdx : 1;
  const colPurchaser = purchaserIdx !== -1 ? purchaserIdx : 2;
  const colType = typeIdx !== -1 ? typeIdx : 3;
  const colCard = cardIdx !== -1 ? cardIdx : 4;
  const colDate = dateIdx !== -1 ? dateIdx : 7;

  for (let i = headerIndex + 1; i < rows.length; i++) {
    const cols = rows[i];
    if (!cols || cols.length === 0) continue;
    if (cols.length < Math.max(colProd, colPurchaser) + 1) continue;

    const productName = sanitizeCsvCell(cols[colProd] || '');
    // Strictly filter out non-membership items (trips, events, merchandise)
    if (!isMembershipProduct(productName)) {
      continue;
    }

    const transactionId = colTx < cols.length ? sanitizeCsvCell(cols[colTx] || '') : '';
    const rawPurchaser = colPurchaser < cols.length ? sanitizeCsvCell(cols[colPurchaser] || '') : '';
    const purchaserType = colType !== -1 && colType < cols.length ? sanitizeCsvCell(cols[colType] || '') : '';
    const cardNumber = colCard < cols.length ? sanitizeCsvCell(cols[colCard] || '') : '';
    const purchaseDate = colDate !== -1 && colDate < cols.length ? sanitizeCsvCell(cols[colDate] || '') : '';

    let rawEmail = '';
    if (emailIdx !== -1 && emailIdx < cols.length) {
      rawEmail = sanitizeCsvCell(cols[emailIdx] || '');
    } else {
      // Check if any column contains a valid email format
      const emailCandidate = cols.find(c => c && c.includes('@') && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.trim()));
      if (emailCandidate) rawEmail = sanitizeCsvCell(emailCandidate);
    }

    const isAssocProduct = isAssociateMembership(productName, purchaserType);
    const rawCardTrimmed = (cardNumber || '').trim().toUpperCase();
    const isKclCard = rawCardTrimmed.startsWith('K');
    const isExplicitAssociateCard = rawCardTrimmed.startsWith('ASSOC') || rawCardTrimmed.startsWith('EXT-') || rawCardTrimmed.startsWith('GUEST-');
    const isNumericGuestCard = /^\d{5,12}$/.test(rawCardTrimmed);
    const isBlankCard = isPlaceholderToken(rawCardTrimmed);

    let cleanCard = '';
    let isAssociate = false;

    if (isAssocProduct) {
      isAssociate = true;
      if (isKclCard || isExplicitAssociateCard) {
        cleanCard = rawCardTrimmed;
      } else if (isNumericGuestCard) {
        cleanCard = `ASSOC-${rawCardTrimmed}`;
      } else if (!isBlankCard) {
        cleanCard = rawCardTrimmed.startsWith('ASSOC') ? rawCardTrimmed : `ASSOC-${rawCardTrimmed}`;
      } else {
        const fallbackTx = (transactionId || '').replace(/[^A-Z0-9]/gi, '').slice(-8).toUpperCase();
        cleanCard = fallbackTx ? `ASSOC-SU-${fallbackTx}` : `ASSOC-SU-${i}`;
      }
    } else if (isKclCard) {
      cleanCard = rawCardTrimmed;
      isAssociate = false;
    } else if (isExplicitAssociateCard) {
      cleanCard = rawCardTrimmed;
      isAssociate = true;
    } else if (isNumericGuestCard || (isBlankCard && transactionId && rawPurchaser)) {
      isAssociate = true;
      if (!isBlankCard) {
        cleanCard = rawCardTrimmed.startsWith('ASSOC') ? rawCardTrimmed : `ASSOC-${rawCardTrimmed}`;
      } else {
        const fallbackTx = (transactionId || '').replace(/[^A-Z0-9]/gi, '').slice(-8).toUpperCase();
        cleanCard = fallbackTx ? `ASSOC-SU-${fallbackTx}` : `ASSOC-SU-${i}`;
      }
    }

    if (cleanCard) {
      const tier = determineMemberTier(productName);
      const formattedName = formatPurchaserName(rawPurchaser);
      const cleanEmail = rawEmail && rawEmail.includes('@') ? rawEmail.trim().toLowerCase() : null;

      // Check if an associate row without a permanent ID matches an earlier row in the same CSV by full name
      let targetKey = cleanCard;
      if (isAssociate && formattedName) {
        for (const [existingKey, existingVal] of recordsMap.entries()) {
          if (
            existingVal.isAssociate &&
            existingVal.name.toLowerCase() === formattedName.toLowerCase()
          ) {
            targetKey = existingKey;
            break;
          }
        }
      }

      const newRecord: KclsuMemberRecord = {
        cardNumber: targetKey,
        name: formattedName,
        rawPurchaser,
        tier,
        productName,
        transactionId,
        purchaseDate,
        isAssociate,
        email: cleanEmail,
        suStatus: 'verified',
      };

      const existing = recordsMap.get(targetKey);
      if (!existing) {
        recordsMap.set(targetKey, newRecord);
      } else {
        // Social-Recreational upgrade strictly overrides Social to Recreational
        const isRecreational = getHigherTier(existing.tier, tier) === 'recreational';
        const preferredProduct = (tier === 'recreational' && existing.tier === 'social')
          ? productName
          : (existing.tier === 'recreational' ? existing.productName : productName);

        recordsMap.set(targetKey, {
          ...existing,
          tier: isRecreational ? 'recreational' : 'social',
          productName: preferredProduct,
          transactionId: newRecord.transactionId || existing.transactionId,
          purchaseDate: newRecord.purchaseDate || existing.purchaseDate,
          email: newRecord.email || existing.email,
          isAssociate: Boolean(existing.isAssociate || newRecord.isAssociate),
          suStatus: 'verified',
        });
      }
    }
  }

  return Array.from(recordsMap.values());
}

export async function fetchMemberFromSupabase(
  cardNumber: string,
  supabaseClient: any
): Promise<KclsuMemberRecord | null> {
  if (!cardNumber || !supabaseClient) return null;
  const cleanId = cardNumber.trim().toUpperCase();

  try {
    const { data, error } = await supabaseClient
      .from('kclsu_roster')
      .select('*')
      .eq('card_number', cleanId)
      .maybeSingle();

    if (error || !data) return null;

    return {
      cardNumber: data.card_number,
      name: data.full_name,
      rawPurchaser: data.raw_purchaser,
      tier: data.tier,
      productName: data.product_name,
      transactionId: data.transaction_id,
      purchaseDate: data.purchase_date || '',
      isAssociate: Boolean(data.is_associate ?? !data.card_number?.startsWith('K')),
      email: data.member_email || null,
      university: data.university || null,
      suStatus: data.su_status || 'verified',
    };
  } catch (err) {
    console.error('Error fetching member from Supabase:', err);
    return null;
  }
}

export async function upsertRosterToSupabase(
  records: KclsuMemberRecord[],
  supabaseClient: any
): Promise<{ count: number; error: any }> {
  if (!supabaseClient || !records.length) return { count: 0, error: 'No records or client' };

  try {
    // Defensively deduplicate by card_number using Social-to-Recreational upgrade rule
    const dedupeMap = new Map<string, KclsuMemberRecord>();
    for (const r of records) {
      const cleanCard = r.cardNumber.trim().toUpperCase();
      const existing = dedupeMap.get(cleanCard);
      if (!existing) {
        dedupeMap.set(cleanCard, { ...r, cardNumber: cleanCard });
      } else {
        const isRecreational = existing.tier === 'recreational' || r.tier === 'recreational';
        const preferredProduct = (r.tier === 'recreational' && existing.tier === 'social')
          ? r.productName
          : (existing.tier === 'recreational' ? existing.productName : r.productName);

        dedupeMap.set(cleanCard, {
          ...existing,
          tier: isRecreational ? 'recreational' : 'social',
          productName: preferredProduct,
          transactionId: r.transactionId || existing.transactionId,
          purchaseDate: r.purchaseDate || existing.purchaseDate,
          email: r.email || existing.email,
          isAssociate: Boolean(existing.isAssociate || r.isAssociate),
          suStatus: r.suStatus || existing.suStatus || 'verified',
        });
      }
    }

    const uniqueRecords = Array.from(dedupeMap.values());

    // Fetch existing DB rows for matching card numbers AND existing associate records for name-based reconciliation
    const cardList = uniqueRecords.map(r => r.cardNumber);
    const { data: existingDbRows } = await supabaseClient
      .from('kclsu_roster')
      .select('*')
      .in('card_number', cardList);

    const existingMap = new Map<string, any>();
    if (Array.isArray(existingDbRows)) {
      existingDbRows.forEach((row: any) => {
        if (row?.card_number) {
          existingMap.set(row.card_number.toUpperCase(), row);
        }
      });
    }

    // Also check if any incoming synthetic associate records (e.g. ASSOC-SU-...) match a manually created ASSOC-26XX record by full name
    const hasIncomingAssociates = uniqueRecords.some(r => r.isAssociate || !r.cardNumber.startsWith('K'));
    const existingAssociateByName = new Map<string, any>();
    if (hasIncomingAssociates) {
      try {
        const { data: allDbRows } = await supabaseClient
          .from('kclsu_roster')
          .select('*');
        if (Array.isArray(allDbRows)) {
          allDbRows.forEach((row: any) => {
            const isAssocRow = Boolean(row?.is_associate || (row?.card_number && !String(row.card_number).toUpperCase().startsWith('K')));
            if (isAssocRow && row?.full_name) {
              existingAssociateByName.set(String(row.full_name).trim().toLowerCase(), row);
              if (row?.card_number) {
                existingMap.set(String(row.card_number).toUpperCase(), row);
              }
            }
          });
        }
      } catch {
        // Non-fatal if full scan is unavailable in mock
      }
    }

    const inserts = uniqueRecords.map(r => {
      let targetCardNumber = r.cardNumber;
      let existing = existingMap.get(targetCardNumber);

      // Reconcile incoming CSV associate row against manually issued ASSOC-26XX record by full name
      if (!existing && (r.isAssociate || !targetCardNumber.startsWith('K')) && r.name) {
        const matchedAssoc = existingAssociateByName.get(r.name.trim().toLowerCase());
        if (matchedAssoc && matchedAssoc.card_number) {
          targetCardNumber = String(matchedAssoc.card_number).toUpperCase();
          existing = matchedAssoc;
        }
      }

      let resolvedName = r.name;
      let resolvedTier = r.tier;

      if (existing) {
        if (existing.tier === 'recreational' && resolvedTier === 'social') {
          resolvedTier = 'recreational';
        }
        if (existing.full_name) {
          const existingName = existing.full_name.trim();
          const incomingName = (r.name || '').trim();

          const existingHasFull = isCompleteFullName(existingName);
          const incomingIsSingleOrMissing = !isCompleteFullName(incomingName);
          const wasManuallyEdited = existingName !== formatPurchaserName(existing.raw_purchaser);

          // Survivor Rule: Retain existing DB name if it has complete First+Last while incoming is single-word/incomplete,
          // or if an admin previously manually edited the name in the database.
          if ((existingHasFull && incomingIsSingleOrMissing) || wasManuallyEdited) {
            resolvedName = existingName;
          }
        }
      }

      const isAssoc = Boolean(r.isAssociate ?? existing?.is_associate ?? !targetCardNumber.startsWith('K'));

      return {
        card_number: targetCardNumber,
        full_name: resolvedName,
        raw_purchaser: r.rawPurchaser,
        tier: resolvedTier,
        product_name: r.productName,
        transaction_id: r.transactionId,
        purchase_date: r.purchaseDate,
        academic_year: '2026/27',
        is_associate: isAssoc,
        member_email: r.email || existing?.member_email || null,
        university: r.university || existing?.university || null,
        su_status: r.suStatus || 'verified',
        updated_at: new Date().toISOString(),
      };
    });

    const { data, error } = await supabaseClient
      .from('kclsu_roster')
      .upsert(inserts, { onConflict: 'card_number' })
      .select();

    if (error) {
      // Fallback if migration 009 columns have not been applied to remote DB yet
      if (String(error?.message || '').includes('column') || String(error?.code || '') === '42703') {
        const legacyInserts = inserts.map(({ is_associate, member_email, university, su_status, ...rest }) => rest);
        const retry = await supabaseClient
          .from('kclsu_roster')
          .upsert(legacyInserts, { onConflict: 'card_number' })
          .select();
        if (!retry.error) {
          return { count: retry.data?.length || legacyInserts.length, error: null };
        }
      }
      console.error('Supabase roster upsert error:', error);
      return { count: 0, error };
    }

    return { count: data?.length || inserts.length, error: null };
  } catch (err: any) {
    console.error('Unexpected error upserting roster:', err);
    return { count: 0, error: err.message };
  }
}


