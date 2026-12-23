#!/usr/bin/env node
/**
 * KCLMC BMC Member Form to BMC Portal Export Converter & Sync Tool (TypeScript Edition)
 *
 * Converts Google Form responses ("BMC Personal Information Insurance Form")
 * into the exact 20-column CSV format required by the British Mountaineering Council (BMC)
 * club portal (`export.csv`).
 *
 * Usage:
 *   npx tsx scripts/format_bmc_export.ts [options]
 *
 * Options:
 *   --form <path>        Path to BMC Insurance Google Form responses CSV
 *   --existing <path>    Path to existing BMC export.csv for preserving BMC numbers
 *   --output <path>      Output CSV path
 *   --new-only           Only export new members not in export.csv
 *   --year <year>        BMC renewal year (default: 2027)
 *   --dry-run            Preview results without writing to disk
 */

import fs from 'fs';
import path from 'path';
import {
  BMC_EXPORT_HEADER,
  DEFAULT_BMC_YEAR,
  parseDob,
  cleanPhoneNumber,
  cleanNameString,
  formatUkPostcode,
  mapBmcMembershipType,
  normalizePersonKey,
  parseCsvRows,
  convertBmcFormToExport,
  serializeBmcExportCsv,
} from '../lib/bmc_export_formatter';

export {
  BMC_EXPORT_HEADER,
  DEFAULT_BMC_YEAR,
  parseDob,
  cleanPhoneNumber,
  cleanNameString,
  formatUkPostcode,
  mapBmcMembershipType,
  normalizePersonKey,
  parseCsvRows,
  convertBmcFormToExport,
  serializeBmcExportCsv,
};
export type { BmcExportRow, BmcRowWarning, BmcSyncStats } from '../lib/bmc_export_formatter';

// CLI Execution Entrypoint
if (process.argv[1] && process.argv[1].endsWith('format_bmc_export.ts')) {
  const args = process.argv.slice(2);
  const getArg = (flag: string) => {
    const idx = args.indexOf(flag);
    return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : null;
  };
  const hasFlag = (flag: string) => args.includes(flag);

  const candidateFormPaths = [
    getArg('--form'),
    path.join(process.env.HOME || '', 'Downloads', 'BMC Personal Information Insurnace Form 26_27 (Responses) - Form responses 1.csv'),
    path.resolve(process.cwd(), 'tests', 'fixtures', 'bmc', 'form_responses.csv'),
  ].filter(Boolean) as string[];

  const formPath = candidateFormPaths.find(p => fs.existsSync(p));

  const candidateExportPaths = [
    getArg('--existing'),
    path.join(process.env.HOME || '', 'Downloads', 'export.csv'),
    path.resolve(process.cwd(), 'tests', 'fixtures', 'bmc', 'export.csv'),
  ].filter(Boolean) as string[];

  const existingPath = candidateExportPaths.find(p => fs.existsSync(p));

  const isNewOnly = hasFlag('--new-only');
  const isDryRun = hasFlag('--dry-run');
  const year = getArg('--year') || DEFAULT_BMC_YEAR;

  let outputPath = getArg('--output');
  if (!outputPath) {
    const dl = path.join(process.env.HOME || '', 'Downloads');
    outputPath = isNewOnly
      ? path.join(dl, 'bmc_new_members_only.csv')
      : path.join(dl, 'bmc_members_updated.csv');
  }

  if (!formPath) {
    console.error('❌ Error: Could not find BMC Google Form responses CSV.');
    console.error('👉 Please specify: --form <path>');
    process.exit(1);
  }

  console.log('\n=================================================================');
  console.log(' 🏔️   KCLMC BMC Membership Form Converter & Sync Engine (TS)');
  console.log('=================================================================');
  console.log(`📄 Form responses: ${path.basename(formPath)}`);
  if (existingPath) {
    console.log(`📑 Existing export: ${path.basename(existingPath)}`);
  } else {
    console.log('📑 Existing export: [None provided]');
  }
  console.log(`📅 Renewal Year:   ${year}`);
  console.log(`🎯 Mode:           ${isNewOnly ? 'New Members Only' : 'Full Merged Roster'}`);

  const formText = fs.readFileSync(formPath, 'utf8');
  const existingText = existingPath ? fs.readFileSync(existingPath, 'utf8') : undefined;

  const { rows, stats } = convertBmcFormToExport(formText, existingText, { year, newOnly: isNewOnly });

  console.log('\n-----------------------------------------------------------------');
  console.log(' 📊 Summary Statistics:');
  console.log('-----------------------------------------------------------------');
  console.log(`  • Form submissions processed:  ${stats.totalSubmissions}`);
  console.log(`  • Unique members in form:      ${stats.uniqueFormMembers}`);
  console.log(`  • Duplicates merged:           ${stats.duplicatesResolved}`);
  if (existingPath) {
    console.log(`  • Existing roster records:     ${stats.existingRecordsCount}`);
    console.log(`  • Matched with existing:       ${stats.existingMatchedCount}`);
  }
  console.log(`  • ✨ NEW members detected:      ${stats.newMembersCount}`);
  console.log(`  • Total rows in output:        ${stats.totalOutputRows}`);

  if (stats.newMembers.length > 0) {
    console.log('\n-----------------------------------------------------------------');
    console.log(' 🆕 New Members Ready for BMC Registration:');
    console.log('-----------------------------------------------------------------');
    stats.newMembers.forEach((m, idx) => {
      const tel = m['Mobile Tel.'] || '[No phone]';
      console.log(`  ${String(idx + 1).padStart(2, ' ')}. ${m.Forenames} ${m.Surname} (${m['Membership Type']}) | DOB: ${m.Dob} | Postcode: ${m.Postcode} | Tel: ${tel}`);
    });
  }

  if (isDryRun) {
    console.log('\n⚠️ Dry-run enabled: No files written.');
  } else {
    const csvContent = serializeBmcExportCsv(rows);
    try {
      fs.writeFileSync(outputPath, csvContent, 'utf8');
      console.log('\n=================================================================');
      console.log('✅ Successfully generated BMC upload file:');
      console.log(`   📂 ${outputPath}`);
      console.log('=================================================================\n');
    } catch (err: any) {
      console.error(`\n❌ Error writing output CSV: ${err.message}`);
      process.exit(1);
    }
  }
}
