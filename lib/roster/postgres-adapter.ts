/**
 * Concrete Adapter 1: PostgresRosterAdapter (Supabase PostgreSQL with RLS Resilience)
 */

import {
  KclsuMemberRecord,
  INITIAL_KCLSU_ROSTER,
  findMemberByCardNumber,
  upsertRosterToSupabase,
  isCompleteFullName,
} from '@/lib/roster';
import { CLUB_CONFIG } from '@/config/club.config';
import { sanitizeUniversity, isAssociateId, sanitizeEmail } from '@/lib/auth';
import type { Profile, SuProcessingStatus } from '@/types/database';
import { createClient, createAdminClient, isSupabaseConfigured } from '@/lib/supabase/server';
import {
  RosterStorageAdapter,
  RosterMemberDirectoryItem,
  UpdateRosterMemberInput,
  PublicPassVerificationResult,
  mapDbRowToRecord,
} from './types';

export class PostgresRosterAdapter implements RosterStorageAdapter {
  isConfigured(): boolean {
    return isSupabaseConfigured();
  }

  async findProfile(userId: string): Promise<Profile | null> {
    if (!this.isConfigured() || !userId) return null;
    try {
      const supabase = await createClient();
      const { data } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle();
      if (data) return data as Profile;

      const admin = createAdminClient();
      const { data: adminData } = await admin.from('profiles').select('*').eq('id', userId).maybeSingle();
      return (adminData as Profile) || null;
    } catch {
      return null;
    }
  }

  async findProfileByStudentId(studentId: string): Promise<Profile | null> {
    if (!this.isConfigured() || !studentId) return null;
    const cleanId = studentId.trim().toUpperCase();
    try {
      const supabase = await createClient();
      const { data } = await supabase.from('profiles').select('*').eq('student_id', cleanId).maybeSingle();
      if (data) return data as Profile;

      const admin = createAdminClient();
      const { data: adminData } = await admin.from('profiles').select('*').eq('student_id', cleanId).maybeSingle();
      return (adminData as Profile) || null;
    } catch {
      return null;
    }
  }

  async upsertProfile(userId: string, data: Partial<Profile>): Promise<Profile | null> {
    if (!this.isConfigured() || !userId) return null;
    const updatePayload = {
      ...data,
      updated_at: new Date().toISOString(),
    };

    try {
      const supabase = await createClient();
      const { data: updated, error } = await supabase
        .from('profiles')
        .update(updatePayload)
        .eq('id', userId)
        .select()
        .maybeSingle();

      if (!error && updated) return updated as Profile;

      const admin = createAdminClient();
      const { data: adminUpdated } = await admin
        .from('profiles')
        .update(updatePayload)
        .eq('id', userId)
        .select()
        .maybeSingle();

      return (adminUpdated as Profile) || null;
    } catch {
      return null;
    }
  }

  async findRosterRecord(cardNumber: string): Promise<KclsuMemberRecord | null> {
    if (!cardNumber) return null;
    const cleanId = cardNumber.trim().toUpperCase();

    if (this.isConfigured()) {
      try {
        const supabase = await createClient();
        const { data: rowFromUser } = await supabase
          .from('kclsu_roster')
          .select('*')
          .eq('card_number', cleanId)
          .maybeSingle();

        if (rowFromUser) {
          return mapDbRowToRecord(rowFromUser);
        }

        const admin = createAdminClient();
        const { data: rowFromAdmin } = await admin
          .from('kclsu_roster')
          .select('*')
          .eq('card_number', cleanId)
          .maybeSingle();

        if (rowFromAdmin) {
          return mapDbRowToRecord(rowFromAdmin);
        }
      } catch (err) {
        console.warn('[PostgresRosterAdapter] findRosterRecord query error:', err);
      }
    }

    // Fallback to seeded initial roster
    const seeded = findMemberByCardNumber(cleanId);
    return seeded || null;
  }

  async findRosterRecordByUserId(userId: string): Promise<KclsuMemberRecord | null> {
    if (!this.isConfigured() || !userId) return null;
    try {
      const supabase = await createClient();
      const { data: rowFromUser } = await supabase
        .from('kclsu_roster')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();

      if (rowFromUser) {
        return mapDbRowToRecord(rowFromUser);
      }

      const admin = createAdminClient();
      const { data: rowFromAdmin } = await admin
        .from('kclsu_roster')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();

      if (rowFromAdmin) {
        return mapDbRowToRecord(rowFromAdmin);
      }
      return null;
    } catch {
      return null;
    }
  }

  async bindRosterRecord(cardNumber: string, userId: string, memberData?: KclsuMemberRecord): Promise<void> {
    if (!this.isConfigured()) return;
    const cleanId = cardNumber.trim().toUpperCase();
    const supabase = await createClient();
    const admin = createAdminClient();

    // If record did not exist in DB yet (was found in seeded array), insert it
    if (memberData) {
      const insertPayload = {
        card_number: cleanId,
        full_name: memberData.name,
        raw_purchaser: memberData.rawPurchaser,
        tier: memberData.tier,
        product_name: memberData.productName,
        transaction_id: memberData.transactionId,
        purchase_date: memberData.purchaseDate,
        academic_year: CLUB_CONFIG.season.academicYear,
        user_id: userId,
      };

      const { error: insErr } = await supabase.from('kclsu_roster').insert(insertPayload);
      if (insErr) {
        await admin.from('kclsu_roster').insert(insertPayload);
      }
    }

    const { error: updateErr } = await supabase
      .from('kclsu_roster')
      .update({ user_id: userId, updated_at: new Date().toISOString() })
      .eq('card_number', cleanId);

    if (updateErr) {
      await admin
        .from('kclsu_roster')
        .update({ user_id: userId, updated_at: new Date().toISOString() })
        .eq('card_number', cleanId);
    }
  }

  async listRosterWithProfiles(): Promise<{
    source: string;
    members: RosterMemberDirectoryItem[];
    socialCount: number;
    recreationalCount: number;
  }> {
    if (!this.isConfigured()) {
      const socialCount = INITIAL_KCLSU_ROSTER.filter(m => m.tier === 'social').length;
      const recCount = INITIAL_KCLSU_ROSTER.filter(m => m.tier === 'recreational').length;
      return {
        source: 'local_fallback',
        members: INITIAL_KCLSU_ROSTER.map(r => ({
          ...r,
          university: r.university || "King's College London",
          isAssociate: Boolean(r.isAssociate ?? isAssociateId(r.cardNumber)),
          suStatus: r.suStatus || 'verified',
          safetyComplete: false,
        })),
        socialCount,
        recreationalCount: recCount,
      };
    }

    const supabase = createAdminClient();
    const { data, error } = await supabase
      .from('kclsu_roster')
      .select('*')
      .order('purchase_date', { ascending: false });

    if (error || !data) {
      throw new Error(error?.message || 'Failed to list roster');
    }

    const { data: profilesData } = await supabase
      .from('profiles')
      .select('id, full_name, student_id, phone, emergency_contact_name, emergency_contact_phone, university');

    const profileByUserId = new Map<string, any>();
    const profileByStudentId = new Map<string, any>();
    (profilesData || []).forEach((p: any) => {
      if (p.id) profileByUserId.set(p.id, p);
      if (p.student_id) profileByStudentId.set(p.student_id.toUpperCase(), p);
    });

    const members: RosterMemberDirectoryItem[] = data.map((row: any) => {
      const prof = (row.user_id ? profileByUserId.get(row.user_id) : null) ||
                   (row.card_number ? profileByStudentId.get(row.card_number.toUpperCase()) : null);

      const hasPhone = Boolean(prof?.phone && prof.phone.trim().length >= 8);
      const hasEmergency = Boolean(prof?.emergency_contact_phone && prof.emergency_contact_phone.trim().length >= 8);
      const safetyComplete = hasPhone && hasEmergency;

      // Layer 3: Linked Profile Authority
      // If roster name only has surname or placeholder, but user's linked profile has complete full name, use profile name
      const rosterNameHasFull = isCompleteFullName(row.full_name);
      const profileNameHasFull = isCompleteFullName(prof?.full_name);
      const resolvedName = rosterNameHasFull ? row.full_name : (profileNameHasFull ? prof.full_name : row.full_name);
      const isAssoc = Boolean(row.is_associate ?? isAssociateId(row.card_number));

      return {
        cardNumber: row.card_number,
        name: resolvedName,
        rawPurchaser: row.raw_purchaser,
        tier: row.tier,
        productName: row.product_name,
        transactionId: row.transaction_id,
        purchaseDate: row.purchase_date || '',
        userId: row.user_id,
        phone: prof?.phone || null,
        emergencyContactName: prof?.emergency_contact_name || null,
        emergencyContactPhone: prof?.emergency_contact_phone || null,
        university: prof?.university || row.university || (isAssoc ? 'Alumni / Associate / Guest' : "King's College London"),
        safetyComplete,
        isAssociate: isAssoc,
        email: row.member_email || null,
        suStatus: (row.su_status as SuProcessingStatus) || 'verified',
      };
    });

    const socialCount = members.filter(m => m.tier === 'social').length;
    const recreationalCount = members.filter(m => m.tier === 'recreational').length;

    return {
      source: 'supabase',
      members,
      socialCount,
      recreationalCount,
    };
  }

  async verifyPublicPass(identifier: string): Promise<PublicPassVerificationResult> {
    const cleanId = identifier.trim().toUpperCase();

    if (this.isConfigured()) {
      try {
        const supabase = await createClient();

        // 1. Check official kclsu_roster
        const { data: rosterData } = await supabase
          .from('kclsu_roster')
          .select('*')
          .eq('card_number', cleanId)
          .maybeSingle();

        if (rosterData) {
          if (rosterData.su_status === 'revoked') {
            return {
              valid: false,
              statusCode: 403,
              error: `Membership pass ${cleanId} has been revoked or deactivated.`,
            };
          }
          const isAssoc = Boolean(rosterData.is_associate ?? isAssociateId(rosterData.card_number));
          return {
            valid: true,
            statusCode: 200,
            member: {
              name: rosterData.full_name,
              tier: rosterData.tier,
              membership_number: rosterData.card_number,
              student_id: rosterData.card_number,
              expires: CLUB_CONFIG.season.validUntil,
              transaction_id: rosterData.transaction_id,
              product_name: rosterData.product_name,
              source: 'Supabase KCLSU Database',
              userId: rosterData.user_id,
              isAssociate: isAssoc,
              suStatus: rosterData.su_status || 'verified',
            },
          };
        }

        // 2. Check memberships table
        let query = supabase.from('memberships').select(`
          id, membership_number, tier, valid_from, valid_until, is_active, payment_reference,
          profiles ( full_name, student_id )
        `);

        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanId);
        query = isUuid ? query.eq('id', cleanId) : query.eq('membership_number', cleanId);

        const { data: memberData } = await query.maybeSingle();
        if (memberData) {
          const profileData = Array.isArray(memberData.profiles) ? memberData.profiles[0] : memberData.profiles;
          return {
            valid: Boolean(memberData.is_active),
            statusCode: 200,
            member: {
              name: profileData?.full_name || 'KCL Climber',
              tier: memberData.tier,
              membership_number: memberData.membership_number,
              expires: memberData.valid_until,
              student_id: profileData?.student_id || null,
              transaction_id: memberData.payment_reference || null,
              source: 'Database',
            },
          };
        }
      } catch (e) {
        console.warn('[PostgresRosterAdapter] verifyPublicPass error:', e);
      }
    }

    // 3. Fallback to initial roster
    const fallback = findMemberByCardNumber(cleanId);
    if (fallback) {
      return {
        valid: true,
        statusCode: 200,
        member: {
          name: fallback.name,
          tier: fallback.tier,
          membership_number: fallback.cardNumber,
          student_id: fallback.cardNumber,
          expires: CLUB_CONFIG.season.validUntil,
          transaction_id: fallback.transactionId,
          product_name: fallback.productName,
          source: 'KCLSU Official Roster (Local)',
        },
      };
    }

    const safeDisplayId = cleanId.replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
    return {
      valid: false,
      statusCode: 404,
      error: `No official KCLMC membership found for ID ${safeDisplayId}`,
    };
  }

  async upsertRosterRecords(records: KclsuMemberRecord[]): Promise<{ count: number; error?: any }> {
    if (!this.isConfigured()) {
      return { count: records.length };
    }
    const admin = createAdminClient();
    return upsertRosterToSupabase(records, admin);
  }

  async updateMemberName(cardNumber: string, fullName: string): Promise<{ success: boolean; error?: string }> {
    const cleanCard = cardNumber.trim().toUpperCase();
    const cleanName = fullName.trim();
    if (!cleanCard || !cleanName) {
      return { success: false, error: 'Student ID and full name are required' };
    }

    if (this.isConfigured()) {
      try {
        const admin = createAdminClient();
        const { error } = await admin
          .from('kclsu_roster')
          .update({
            full_name: cleanName,
            updated_at: new Date().toISOString(),
          })
          .eq('card_number', cleanCard);

        if (error) {
          return { success: false, error: error.message };
        }
        return { success: true };
      } catch (err: any) {
        return { success: false, error: err.message };
      }
    }

    return { success: true };
  }

  async createAssociateRecord(record: KclsuMemberRecord): Promise<{ success: boolean; member?: KclsuMemberRecord; error?: string }> {
    if (!this.isConfigured()) {
      return { success: true, member: record };
    }

    try {
      const admin = createAdminClient();
      const fullPayload: Record<string, any> = {
        card_number: record.cardNumber,
        full_name: record.name,
        raw_purchaser: record.rawPurchaser,
        tier: record.tier,
        product_name: record.productName,
        transaction_id: record.transactionId,
        purchase_date: record.purchaseDate,
        academic_year: CLUB_CONFIG.season.academicYear,
        is_associate: true,
        member_email: record.email || null,
        university: record.university || 'Alumni / Associate / Guest',
        su_status: record.suStatus || 'awaiting_su',
        updated_at: new Date().toISOString(),
      };

      let { data, error } = await admin
        .from('kclsu_roster')
        .insert(fullPayload)
        .select()
        .maybeSingle();

      // Fallback if migration 009 columns have not been applied yet
      if (error && (String(error.message || '').includes('column') || String(error.code || '') === '42703')) {
        const { is_associate, member_email, university, su_status, ...legacyPayload } = fullPayload;
        const retry = await admin
          .from('kclsu_roster')
          .insert(legacyPayload)
          .select()
          .maybeSingle();
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        return { success: false, error: error.message };
      }

      return {
        success: true,
        member: data ? mapDbRowToRecord(data) : record,
      };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  async updateRosterMember(cardNumber: string, updates: UpdateRosterMemberInput): Promise<{ success: boolean; member?: KclsuMemberRecord; error?: string }> {
    const cleanCard = cardNumber.trim().toUpperCase();
    if (!this.isConfigured()) {
      return { success: true };
    }

    try {
      const admin = createAdminClient();
      const updatePayload: Record<string, any> = {
        updated_at: new Date().toISOString(),
      };
      if (updates.fullName !== undefined) updatePayload.full_name = updates.fullName.trim();
      if (updates.tier !== undefined) updatePayload.tier = updates.tier;
      if (updates.email !== undefined) updatePayload.member_email = updates.email ? sanitizeEmail(updates.email) : null;
      if (updates.university !== undefined) updatePayload.university = updates.university ? sanitizeUniversity(updates.university) : null;
      if (updates.suStatus !== undefined) updatePayload.su_status = updates.suStatus;

      let { data, error } = await admin
        .from('kclsu_roster')
        .update(updatePayload)
        .eq('card_number', cleanCard)
        .select()
        .maybeSingle();

      if (error && (String(error.message || '').includes('column') || String(error.code || '') === '42703')) {
        const { member_email, university, su_status, ...legacyPayload } = updatePayload;
        const retry = await admin
          .from('kclsu_roster')
          .update(legacyPayload)
          .eq('card_number', cleanCard)
          .select()
          .maybeSingle();
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        return { success: false, error: error.message };
      }

      return {
        success: true,
        member: data ? mapDbRowToRecord(data) : undefined,
      };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  async deleteRosterMember(cardNumber: string): Promise<{ success: boolean; error?: string }> {
    const cleanCard = cardNumber.trim().toUpperCase();
    if (!this.isConfigured()) {
      return { success: true };
    }

    try {
      const admin = createAdminClient();
      // Clear student_id on any bound profile first
      await admin
        .from('profiles')
        .update({ student_id: null, updated_at: new Date().toISOString() })
        .eq('student_id', cleanCard);

      const { error } = await admin
        .from('kclsu_roster')
        .delete()
        .eq('card_number', cleanCard);

      if (error) {
        return { success: false, error: error.message };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }
}
