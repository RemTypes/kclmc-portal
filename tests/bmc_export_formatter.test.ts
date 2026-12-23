import { test, describe } from 'vitest';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import {
  parseDob,
  cleanPhoneNumber,
  cleanNameString,
  formatUkPostcode,
  mapBmcMembershipType,
  convertBmcFormToExport,
  serializeBmcExportCsv,
  BMC_EXPORT_HEADER,
  DEFAULT_BMC_YEAR,
} from '../lib/bmc_export_formatter';
import { isAdminNavLinkActive } from '../lib/admin_nav';

describe('BMC Member Form to Export Formatter (TypeScript)', () => {
  describe('parseDob', () => {
    test('handles standard ISO format', () => {
      assert.strictEqual(parseDob('2005-10-01'), '2005-10-01');
      assert.strictEqual(parseDob('2001.9.14'), '2001-09-14');
    });

    test('handles UK DMY format with slashes and dots', () => {
      assert.strictEqual(parseDob('01/10/2005'), '2005-10-01');
      assert.strictEqual(parseDob('17/09/2006'), '2006-09-17');
      assert.strictEqual(parseDob('15.04.1999'), '1999-04-15');
      assert.strictEqual(parseDob('18.05.2006.'), '2006-05-18');
    });

    test('handles 2-digit years', () => {
      assert.strictEqual(parseDob('30/10/03'), '2003-10-30');
    });

    test('handles word months and ordinal suffixes', () => {
      assert.strictEqual(parseDob('30 October 2006'), '2006-10-30');
      assert.strictEqual(parseDob('6th of april 2007'), '2007-04-06');
      assert.strictEqual(parseDob('1st Jan 2005'), '2005-01-01');
    });
  });

  describe('cleanPhoneNumber', () => {
    test('cleans valid phone numbers and adds standard UK +44 formatting', () => {
      assert.strictEqual(cleanPhoneNumber('+44 7700900101'), '+44 7700900101');
      assert.strictEqual(cleanPhoneNumber('+447700900102'), '+44 7700900102');
      assert.strictEqual(cleanPhoneNumber('+44 07700 900107'), '+44 7700900107');
      assert.strictEqual(cleanPhoneNumber('07700900104'), '+44 7700900104');
      assert.strictEqual(cleanPhoneNumber('7700900108'), '+44 7700900108');
      assert.strictEqual(cleanPhoneNumber('+33 0612345678'), '+33 612345678');
      assert.strictEqual(cleanPhoneNumber('+49 1511234567'), '+49 1511234567');
    });

    test('filters out invalid country names, scientific notation, or text', () => {
      assert.strictEqual(cleanPhoneNumber('United Kingdom'), '');
      assert.strictEqual(cleanPhoneNumber('03.85959E+11'), '');
      assert.strictEqual(cleanPhoneNumber('04.4745E+11'), '');
      assert.strictEqual(cleanPhoneNumber(''), '');
      assert.strictEqual(cleanPhoneNumber(null), '');
    });
  });

  describe('cleanNameString', () => {
    test('properly title-cases all-caps and all-lowercase names', () => {
      assert.strictEqual(cleanNameString('GEORGE PARK'), 'George Park');
      assert.strictEqual(cleanNameString('daniel okoro'), 'Daniel Okoro');
      assert.strictEqual(cleanNameString('Hana-Mae'), 'Hana-Mae');
    });
  });

  describe('formatUkPostcode', () => {
    test('normalizes UK postcodes with uppercase and 1 space', () => {
      assert.strictEqual(formatUkPostcode('SW1A 1AA'), 'SW1A 1AA');
      assert.strictEqual(formatUkPostcode('OX11AA'), 'OX1 1AA');
      assert.strictEqual(formatUkPostcode('se11aa'), 'SE1 1AA');
      assert.strictEqual(formatUkPostcode('EC1A 1BB (london post code SE1 1AA)'), 'EC1A 1BB');
    });
  });

  describe('mapBmcMembershipType', () => {
    test('maps membership strings accurately', () => {
      assert.strictEqual(mapBmcMembershipType('Recreational Student'), 'Student');
      assert.strictEqual(mapBmcMembershipType('Student'), 'Student');
      assert.strictEqual(mapBmcMembershipType('Associate'), 'Individual');
      assert.strictEqual(mapBmcMembershipType('Individual'), 'Individual');
    });
  });

  describe('Full conversion pipeline', () => {
    test('correctly parses fixtures and merges records', () => {
      const formPath = path.resolve(process.cwd(), 'tests', 'fixtures', 'bmc', 'form_responses.csv');
      const exportPath = path.resolve(process.cwd(), 'tests', 'fixtures', 'bmc', 'export.csv');

      const formCsvText = fs.readFileSync(formPath, 'utf8');
      const exportCsvText = fs.readFileSync(exportPath, 'utf8');

      const { rows, stats } = convertBmcFormToExport(formCsvText, exportCsvText, { year: '2027' });

      assert.strictEqual(stats.totalSubmissions, 10);
      assert.strictEqual(stats.uniqueFormMembers, 8);
      assert.strictEqual(stats.duplicatesResolved, 2);
      assert.strictEqual(stats.existingRecordsCount, 5);
      assert.strictEqual(stats.existingMatchedCount, 5);
      assert.strictEqual(stats.newMembersCount, 3);
      assert.strictEqual(stats.totalOutputRows, 8);

      // Verify header columns present in every row
      for (const r of rows) {
        for (const col of BMC_EXPORT_HEADER) {
          assert.ok(col in r, `Column ${col} missing in row`);
        }
      }

      // Verify preserved C-number and committee metadata
      const alice = rows.find(r => r.Forenames === 'Alice' && r.Surname === 'Mercer');
      assert.ok(alice);
      assert.strictEqual(alice['BMC Ref'], 'C900001');
      assert.strictEqual(alice['Membership Title'], 'Vice President');
      assert.strictEqual(alice['Contact Type'], 'Main Club Contact');

      // Verify new member added without BMC Ref
      const fiona = rows.find(r => r.Forenames === 'Fiona' && r.Surname === 'Hale');
      assert.ok(fiona);
      assert.strictEqual(fiona['BMC Ref'], '');
      assert.strictEqual(fiona.Dob, '2006-07-27');
      assert.strictEqual(fiona['Address 1'], 'Flat 13, Synthetic House, Dummy Street');
      assert.strictEqual(fiona.Town, 'Lambeth, London');
      assert.strictEqual(fiona.Postcode, 'SE11 1AA');
      assert.strictEqual(fiona.Email, 'fiona.hale@example.com');
      assert.strictEqual(fiona['Mobile Tel.'], '+44 7700900106');
      assert.strictEqual(fiona['Membership Type'], 'Student');

      // Verify Associate maps to Individual
      const hana = rows.find(r => r.Forenames === 'Hana' && r.Surname === 'Kim-Sato');
      assert.ok(hana);
      assert.strictEqual(hana['Membership Type'], 'Individual');
      assert.strictEqual(hana.Postcode, 'OX1 1AA');
      assert.strictEqual(hana['Mobile Tel.'], '+44 7700900108');

      // Check CSV serialization
      const csvStr = serializeBmcExportCsv(rows);
      assert.ok(csvStr.startsWith(BMC_EXPORT_HEADER.join(',')));
      assert.strictEqual(csvStr.trim().split('\n').length, 9); // 1 header + 8 rows
    });

    test('supports new-only mode', () => {
      const formPath = path.resolve(process.cwd(), 'tests', 'fixtures', 'bmc', 'form_responses.csv');
      const exportPath = path.resolve(process.cwd(), 'tests', 'fixtures', 'bmc', 'export.csv');

      const formCsvText = fs.readFileSync(formPath, 'utf8');
      const exportCsvText = fs.readFileSync(exportPath, 'utf8');

      const { rows, stats } = convertBmcFormToExport(formCsvText, exportCsvText, { newOnly: true });

      assert.strictEqual(rows.length, 3);
      assert.strictEqual(stats.newMembersCount, 3);
      for (const r of rows) {
        assert.strictEqual(r['BMC Ref'], '');
      }
    });

    test('throws on empty or header-only CSV', () => {
      assert.throws(() => convertBmcFormToExport(''), /No rows found/);
      assert.throws(() => convertBmcFormToExport('Timestamp,Forenames,Surname\n'), /No rows found/);
    });

    test('counts skipped rows missing both forename and surname and emits warnings for missing critical fields', () => {
      const formCsv = [
        'Timestamp,Forenames,Surname,Date of Birth,Address Line 1,Town/City,Postcode,Email Address,Mobile Number,Membership Type',
        '01/10/2026 10:00:00,,,,10 Example St,London,SW1A 1AA,blank@example.com,07700900199,Student',
        '01/10/2026 10:05:00,Alice,Smith,,1 High St,London,,alice@example.com,United Kingdom,Student',
      ].join('\n');

      const { rows, stats } = convertBmcFormToExport(formCsv);

      assert.strictEqual(stats.skippedRowsCount, 1);
      assert.strictEqual(stats.uniqueFormMembers, 1);
      assert.strictEqual(rows.length, 1);
      assert.strictEqual(rows[0].Year, DEFAULT_BMC_YEAR);
      assert.strictEqual(stats.warnings.length, 1);
      assert.strictEqual(stats.warnings[0].memberName, 'Alice Smith');
      assert.deepStrictEqual(stats.warnings[0].missingFields, ['Dob', 'Postcode', 'Mobile Tel.']);
    });

    test('applies default year and custom year override when no existing export is provided', () => {
      const formCsv = [
        'Timestamp,Forenames,Surname,Date of Birth,Address Line 1,Town/City,Postcode,Email Address,Mobile Number,Membership Type',
        '01/10/2026 10:00:00,Bob,Jones,2004-05-12,2 Example St,London,NW1 1AA,bob@example.com,07700900123,Student',
      ].join('\n');

      const defaultRes = convertBmcFormToExport(formCsv);
      assert.strictEqual(defaultRes.rows[0].Year, '2027');

      const customRes = convertBmcFormToExport(formCsv, undefined, { year: '2028' });
      assert.strictEqual(customRes.rows[0].Year, '2028');
      assert.strictEqual(customRes.stats.warnings.length, 0);
    });

    test('parses multiline quoted address fields without splitting rows', () => {
      const multilineCsv = [
        'Timestamp,Forenames,Surname,Date of Birth,Address Line 1,Town/City,Postcode,Email Address,Mobile Number,Membership Type',
        '01/10/2026 10:00:00,Clara,Peak,2004-06-15,"Flat 4\nAlpine House, Strand",London,WC2R 2LS,clara@example.com,+44 7700900101,Student',
        '01/10/2026 10:05:00,Ben,Ridge,2003-08-20,22 High Street,London,SE1 9NQ,ben@example.com,07700900102,Student',
      ].join('\n');

      const { rows, stats } = convertBmcFormToExport(multilineCsv);
      assert.strictEqual(stats.totalSubmissions, 2);
      assert.strictEqual(rows.length, 2);
      assert.strictEqual(rows[0].Forenames, 'Clara');
      assert.strictEqual(rows[0]['Address 1'], 'Flat 4\nAlpine House, Strand');
      assert.strictEqual(rows[0].Postcode, 'WC2R 2LS');
      assert.strictEqual(rows[1].Forenames, 'Ben');
    });

    test('neutralizes CSV formula-injection payloads while preserving international phone numbers', () => {
      const csv = serializeBmcExportCsv([
        {
          Year: '2027',
          'Club Ref': '',
          'BMC Ref': '',
          Title: '',
          Forenames: '=CMD|\' /C calc\'!A0',
          Surname: '@SUM(1,2)',
          Dob: '2004-01-01',
          'Address 1': '-2+3',
          'Address 2': '+cmd',
          'Address 3': '',
          Town: 'London',
          County: '',
          Postcode: 'SW1A 1AA',
          Email: 'safe@example.com',
          'Home Tel.': '',
          'Mobile Tel.': '+44 7700900101',
          'Membership Title': '',
          'Membership Type': 'Student',
          'Contact Type': '',
          'Member Status': '',
        },
      ]);

      const dataLine = csv.trim().split('\n')[1];
      assert.ok(dataLine.includes("'=CMD|' /C calc'!A0"), `Expected escaped =CMD formula in: ${dataLine}`);
      assert.ok(dataLine.includes("\"'@SUM(1,2)\""), `Expected escaped @SUM formula in: ${dataLine}`);
      assert.ok(dataLine.includes("'-2+3"), `Expected escaped -2+3 formula in: ${dataLine}`);
      assert.ok(dataLine.includes("'+cmd"), `Expected escaped +cmd formula in: ${dataLine}`);
      assert.ok(dataLine.includes(',+44 7700900101,'), `Expected unescaped +44 phone in: ${dataLine}`);
    });
  });

  describe('AdminNav active route matching', () => {
    test('distinguishes /admin/bmc-formatter from /admin/bmc', () => {
      assert.strictEqual(isAdminNavLinkActive('/admin/bmc-formatter', '/admin/bmc-formatter'), true);
      assert.strictEqual(isAdminNavLinkActive('/admin/bmc-formatter', '/admin/bmc'), false);
      assert.strictEqual(isAdminNavLinkActive('/admin/bmc', '/admin/bmc'), true);
      assert.strictEqual(isAdminNavLinkActive('/admin/bmc/subpage', '/admin/bmc'), true);
      assert.strictEqual(isAdminNavLinkActive('/admin', '/admin'), true);
      assert.strictEqual(isAdminNavLinkActive('/admin/bmc', '/admin'), false);
    });
  });
});
