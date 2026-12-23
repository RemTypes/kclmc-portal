/**
 * Concrete Adapter 2: InMemoryRosterAdapter (Offline, Test-Isolated, Zero-DB)
 */

import {
  KclsuMemberRecord,
  INITIAL_KCLSU_ROSTER,
  isCompleteFullName,
  formatPurchaserName,
} from '@/lib/roster';
import type { Profile } from '@/types/database';
import {
  RosterStorageAdapter,
  RosterMemberDirectoryItem,
  UpdateRosterMemberInput,
  PublicPassVerificationResult,
} from './types';

export class InMemoryRosterAdapter implements RosterStorageAdapter {
  private rosterMap = new Map<string, KclsuMemberRecord>();
  private profileMap = new Map<string, Profile>();
  private userToCardMap = new Map<string, string>();

  constructor() {
    INITIAL_KCLSU_ROSTER.forEach(m => {
      this.rosterMap.set(m.cardNumber.toUpperCase(), { ...m });
    });
  }

  isConfigured(): boolean {
    return true;
  }

  async findProfile(userId: string): Promise<Profile | null> {
    return this.profileMap.get(userId) || null;
  }

  async findProfileByStudentId(studentId: string): Promise<Profile | null> {
    const clean = studentId.trim().toUpperCase();
    for (const p of this.profileMap.values()) {
      if (p.student_id?.toUpperCase() === clean) return p;
    }
    return null;
  }

  async upsertProfile(userId: string, data: Partial<Profile>): Promise<Profile | null> {
    const existing = this.profileMap.get(userId) || ({ id: userId } as Profile);
    const updated = { ...existing, ...data, updated_at: new Date().toISOString() } as Profile;
    this.profileMap.set(userId, updated);
    return updated;
  }

  async findRosterRecord(cardNumber: string): Promise<KclsuMemberRecord | null> {
    return this.rosterMap.get(cardNumber.trim().toUpperCase()) || null;
  }

  async findRosterRecordByUserId(userId: string): Promise<KclsuMemberRecord | null> {
    const card = this.userToCardMap.get(userId);
    if (!card) return null;
    return this.findRosterRecord(card);
  }

  async bindRosterRecord(cardNumber: string, userId: string, memberData?: KclsuMemberRecord): Promise<void> {
    const clean = cardNumber.trim().toUpperCase();
    if (memberData && !this.rosterMap.has(clean)) {
      this.rosterMap.set(clean, memberData);
    }
    this.userToCardMap.set(userId, clean);
  }

  async listRosterWithProfiles(): Promise<{
    source: string;
    members: RosterMemberDirectoryItem[];
    socialCount: number;
    recreationalCount: number;
  }> {
    const records = Array.from(this.rosterMap.values());
    const members: RosterMemberDirectoryItem[] = records.map(r => {
      let matchedProf: Profile | undefined;
      for (const p of this.profileMap.values()) {
        if (p.student_id?.toUpperCase() === r.cardNumber.toUpperCase()) {
          matchedProf = p;
          break;
        }
      }

      const hasPhone = Boolean(matchedProf?.phone && matchedProf.phone.trim().length >= 8);
      const hasEmergency = Boolean(matchedProf?.emergency_contact_phone && matchedProf.emergency_contact_phone.trim().length >= 8);

      // Layer 3: Linked Profile Authority
      const rosterNameHasFull = isCompleteFullName(r.name);
      const profileNameHasFull = isCompleteFullName(matchedProf?.full_name);
      const resolvedName = rosterNameHasFull ? r.name : (profileNameHasFull ? matchedProf!.full_name : r.name);

      return {
        ...r,
        name: resolvedName,
        phone: matchedProf?.phone || null,
        emergencyContactName: matchedProf?.emergency_contact_name || null,
        emergencyContactPhone: matchedProf?.emergency_contact_phone || null,
        university: matchedProf?.university || r.university || (r.isAssociate ? 'Associate / Guest' : "King's College London"),
        safetyComplete: hasPhone && hasEmergency,
        isAssociate: Boolean(r.isAssociate),
        email: r.email || null,
        suStatus: r.suStatus || 'verified',
      };
    });

    return {
      source: 'in_memory',
      members,
      socialCount: members.filter(m => m.tier === 'social').length,
      recreationalCount: members.filter(m => m.tier === 'recreational').length,
    };
  }

  async verifyPublicPass(identifier: string): Promise<PublicPassVerificationResult> {
    const clean = identifier.trim().toUpperCase();
    const record = this.rosterMap.get(clean);
    if (record) {
      if (record.suStatus === 'revoked') {
        return {
          valid: false,
          statusCode: 403,
          error: `Membership for ID ${clean} has been revoked`,
        };
      }
      return {
        valid: true,
        statusCode: 200,
        member: {
          name: record.name,
          tier: record.tier,
          membership_number: record.cardNumber,
          student_id: record.cardNumber,
          expires: '2027-08-31',
          transaction_id: record.transactionId,
          product_name: record.productName,
          source: 'In-Memory Test Adapter',
        },
      };
    }
    return {
      valid: false,
      statusCode: 404,
      error: `No official KCLMC membership found for ID ${clean}`,
    };
  }

  async upsertRosterRecords(records: KclsuMemberRecord[]): Promise<{ count: number }> {
    const normalizeName = (s: string) => s.toLowerCase().replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim();
    records.forEach(r => {
      let cleanCard = r.cardNumber.toUpperCase();

      // Reconcile pending associate records by full name if incoming is an associate row with a generated ID
      if (r.isAssociate) {
        const incomingNorm = normalizeName(r.name);
        for (const [existingCard, existingRec] of this.rosterMap.entries()) {
          if (existingRec.isAssociate && normalizeName(existingRec.name) === incomingNorm) {
            cleanCard = existingCard;
            break;
          }
        }
      }

      const existing = this.rosterMap.get(cleanCard);
      let resolvedName = r.name;
      if (existing && existing.name) {
        const existingHasFull = isCompleteFullName(existing.name);
        const incomingIsSingleOrMissing = !isCompleteFullName(r.name);
        const wasManuallyEdited = existing.name !== formatPurchaserName(existing.rawPurchaser);
        if ((existingHasFull && incomingIsSingleOrMissing) || wasManuallyEdited) {
          resolvedName = existing.name;
        }
      }
      this.rosterMap.set(cleanCard, {
        ...r,
        cardNumber: cleanCard,
        name: resolvedName,
        isAssociate: r.isAssociate ?? existing?.isAssociate ?? false,
        email: r.email || existing?.email || null,
        university: r.university || existing?.university || null,
        suStatus: r.suStatus || 'verified',
      });
    });
    return { count: records.length };
  }

  async updateMemberName(cardNumber: string, fullName: string): Promise<{ success: boolean; error?: string }> {
    const cleanCard = cardNumber.trim().toUpperCase();
    const cleanName = fullName.trim();
    const existing = this.rosterMap.get(cleanCard);
    if (!existing) {
      return { success: false, error: `Member ${cleanCard} not found in roster` };
    }
    this.rosterMap.set(cleanCard, { ...existing, name: cleanName });
    return { success: true };
  }

  async createAssociateRecord(record: KclsuMemberRecord): Promise<{
    success: boolean;
    member?: KclsuMemberRecord;
    error?: string;
  }> {
    const cardNumber = record.cardNumber.trim().toUpperCase();
    if (this.rosterMap.has(cardNumber)) {
      return { success: false, error: `ID ${cardNumber} already exists in the roster` };
    }
    this.rosterMap.set(cardNumber, { ...record, cardNumber });
    return { success: true, member: { ...record, cardNumber } };
  }

  async updateRosterMember(cardNumber: string, updates: UpdateRosterMemberInput): Promise<{
    success: boolean;
    member?: KclsuMemberRecord;
    error?: string;
  }> {
    const cleanCard = cardNumber.trim().toUpperCase();
    const existing = this.rosterMap.get(cleanCard);
    if (!existing) {
      return { success: false, error: `Member ${cleanCard} not found in roster` };
    }

    const updated: KclsuMemberRecord = { ...existing };
    if (updates.fullName !== undefined) updated.name = updates.fullName.trim();
    if (updates.tier !== undefined) {
      updated.tier = updates.tier;
      updated.productName = updated.isAssociate
        ? (updates.tier === 'recreational'
            ? 'KCL Mountaineering Associate Recreational Membership 2026/27'
            : 'KCL Mountaineering Associate Social Membership 2026/27')
        : (updates.tier === 'recreational'
            ? 'KCL Mountaineering Club Recreational Membership 2026/27'
            : 'KCL Mountaineering Club Social Membership 2026/27');
    }
    if (updates.email !== undefined) updated.email = updates.email?.trim() || null;
    if (updates.university !== undefined) updated.university = updates.university?.trim() || null;
    if (updates.suStatus !== undefined) updated.suStatus = updates.suStatus;

    this.rosterMap.set(cleanCard, updated);
    return { success: true, member: updated };
  }

  async deleteRosterMember(cardNumber: string): Promise<{ success: boolean; error?: string }> {
    const cleanCard = cardNumber.trim().toUpperCase();
    if (!this.rosterMap.has(cleanCard)) {
      return { success: false, error: `Member ${cleanCard} not found in roster` };
    }
    this.rosterMap.delete(cleanCard);
    return { success: true };
  }
}
