#!/usr/bin/env python3
"""
Unit tests for KCLMC BMC Export Formatter (Python)
"""

import unittest
import os
import sys

# Add project root to sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from scripts.format_bmc_export import (
    parse_dob,
    clean_phone,
    clean_name,
    format_uk_postcode,
    map_membership_type,
    normalize_name_key,
    convert_and_sync,
    BMC_HEADER,
)


class TestBmcExportFormatter(unittest.TestCase):
    def test_parse_dob_iso(self):
        self.assertEqual(parse_dob('2005-10-01'), '2005-10-01')
        self.assertEqual(parse_dob('2001.9.14'), '2001-09-14')
        self.assertEqual(parse_dob('2001/09/14'), '2001-09-14')

    def test_parse_dob_dmy(self):
        self.assertEqual(parse_dob('01/10/2005'), '2005-10-01')
        self.assertEqual(parse_dob('17/09/2006'), '2006-09-17')
        self.assertEqual(parse_dob('15.04.1999'), '1999-04-15')
        self.assertEqual(parse_dob('18.05.2006.'), '2006-05-18')  # trailing dot
        self.assertEqual(parse_dob('29/10/2005 '), '2005-10-29')  # trailing space

    def test_parse_dob_2digit_year(self):
        self.assertEqual(parse_dob('30/10/03'), '2003-10-30')
        self.assertEqual(parse_dob('15/06/98'), '1998-06-15')

    def test_parse_dob_word_months(self):
        self.assertEqual(parse_dob('30 October 2006'), '2006-10-30')
        self.assertEqual(parse_dob('15 Jan 2004'), '2004-01-15')

    def test_clean_phone_valid(self):
        self.assertEqual(clean_phone('+44 7700900101'), '+44 7700900101')
        self.assertEqual(clean_phone('07700900104'), '+44 7700900104')
        self.assertEqual(clean_phone('7700900108'), '+44 7700900108')
        self.assertEqual(clean_phone('+33 612345678'), '+33 612345678')
        self.assertEqual(clean_phone('+49 151 1234567'), '+49 151 1234567')

    def test_clean_phone_invalid_text(self):
        self.assertEqual(clean_phone('United Kingdom'), '')
        self.assertEqual(clean_phone('None'), '')
        self.assertEqual(clean_phone(''), '')
        self.assertEqual(clean_phone(None), '')

    def test_clean_name(self):
        self.assertEqual(clean_name('GEORGE PARK'), 'George Park')
        self.assertEqual(clean_name('daniel okoro'), 'Daniel Okoro')
        self.assertEqual(clean_name('Jane Mary Lee '), 'Jane Mary Lee')
        self.assertEqual(clean_name('Hana-Mae'), 'Hana-Mae')

    def test_format_uk_postcode(self):
        self.assertEqual(format_uk_postcode('SW1A 1AA'), 'SW1A 1AA')
        self.assertEqual(format_uk_postcode('OX11AA'), 'OX1 1AA')
        self.assertEqual(format_uk_postcode('se11aa'), 'SE1 1AA')
        self.assertEqual(format_uk_postcode('sw81aa'), 'SW8 1AA')
        self.assertEqual(format_uk_postcode('EC1A 1BB (london post code SE1 1AA) '), 'EC1A 1BB')
        self.assertEqual(format_uk_postcode('75016'), '75016')

    def test_map_membership_type(self):
        self.assertEqual(map_membership_type('Recreational Student'), 'Student')
        self.assertEqual(map_membership_type('Student'), 'Student')
        self.assertEqual(map_membership_type('Associate'), 'Individual')
        self.assertEqual(map_membership_type('Individual'), 'Individual')
        self.assertEqual(map_membership_type(''), 'Student')

    def test_full_pipeline_with_fixtures(self):
        form_path = os.path.join(os.path.dirname(__file__), 'fixtures', 'bmc', 'form_responses.csv')
        export_path = os.path.join(os.path.dirname(__file__), 'fixtures', 'bmc', 'export.csv')

        rows, stats = convert_and_sync(form_path, export_path, year='2027')

        self.assertEqual(stats['total_submissions'], 10)
        self.assertEqual(stats['unique_form_members'], 8)
        self.assertEqual(stats['duplicates_resolved'], 2)
        self.assertEqual(stats['existing_records_count'], 5)
        self.assertEqual(stats['existing_matched_count'], 5)
        self.assertEqual(stats['new_members_count'], 3)
        self.assertEqual(stats['total_output_rows'], 8)

        # Check BMC header columns
        for r in rows:
            for col in BMC_HEADER:
                self.assertIn(col, r)

        # Verify existing member BMC ref preserved
        alice = next(r for r in rows if r['Forenames'] == 'Alice' and r['Surname'] == 'Mercer')
        self.assertEqual(alice['BMC Ref'], 'C900001')
        self.assertEqual(alice['Membership Title'], 'Vice President')
        self.assertEqual(alice['Contact Type'], 'Main Club Contact')

        # Verify new member added without BMC Ref
        fiona = next(r for r in rows if r['Forenames'] == 'Fiona' and r['Surname'] == 'Hale')
        self.assertEqual(fiona['BMC Ref'], '')
        self.assertEqual(fiona['Dob'], '2006-07-27')
        self.assertEqual(fiona['Address 1'], 'Flat 13, Synthetic House, Dummy Street')
        self.assertEqual(fiona['Town'], 'Lambeth, London')
        self.assertEqual(fiona['Postcode'], 'SE11 1AA')
        self.assertEqual(fiona['Email'], 'fiona.hale@example.com')
        self.assertEqual(fiona['Mobile Tel.'], '+44 7700900106')
        self.assertEqual(fiona['Membership Type'], 'Student')

    def test_new_only_mode(self):
        form_path = os.path.join(os.path.dirname(__file__), 'fixtures', 'bmc', 'form_responses.csv')
        export_path = os.path.join(os.path.dirname(__file__), 'fixtures', 'bmc', 'export.csv')

        rows, stats = convert_and_sync(form_path, export_path, new_only=True)
        self.assertEqual(len(rows), 3)
        self.assertEqual(stats['new_members_count'], 3)
        for r in rows:
            self.assertEqual(r['BMC Ref'], '')


if __name__ == '__main__':
    unittest.main()
