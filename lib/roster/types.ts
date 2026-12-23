/**
 * MemberRoster Shared Types & Seam Interface
 *
 * Extracted from service.ts to avoid circular imports between
 * storage adapters (D1, Postgres, In-Memory) and MemberRosterService.
 */

import type { KclsuMemberRecord } from '@/lib/roster';
import type { SafetyCompletenessResult } from '@/lib/safety';
import { isAssociateId } from '@/lib/auth';
import type { Profile, Membership, SuProcessingStatus } from '@/types/database';

export interface RosterMemberDirectoryItem {
  cardNumber: string;
  name: string;
  rawPurchaser: string;
  tier: 'social' | 'recreational';
  productName: string;
  transactionId: string;
  purchaseDate: string;
  userId?: string | null;
  phone?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  university?: string | null;
  safetyComplete: boolean;
  isAssociate?: boolean;
  email?: string | null;
  suStatus?: SuProcessingStatus;
}

export interface CreateAssociateMemberInput {
  fullName: string;
  tier: 'social' | 'recreational';
  cardNumber?: string | null;
  customCardNumber?: string | null;
  email?: string | null;
  university?: string | null;
  suStatus?: SuProcessingStatus;
  transactionId?: string | null;
}

export interface UpdateRosterMemberInput {
  fullName?: string;
  tier?: 'social' | 'recreational';
  email?: string | null;
  university?: string | null;
  suStatus?: SuProcessingStatus;
}

export interface PassResolutionResult {
  authenticated: boolean;
  user: {
    id: string;
    email?: string | null;
    fullName?: string;
    role: number;
  } | null;
  profile: Profile | null;
  boundStudentId: string | null;
  suRecord: KclsuMemberRecord | null;
  membership: Membership | null;
  safetyCheck: SafetyCompletenessResult;
  error?: string;
}

export interface LinkMemberResult {
  success: boolean;
  member?: KclsuMemberRecord;
  message?: string;
  error?: string;
  statusCode: number;
}

export interface PublicPassVerificationResult {
  valid: boolean;
  member?: {
    name: string;
    tier: string;
    membership_number: string;
    student_id?: string | null;
    expires: string;
    transaction_id?: string | null;
    product_name?: string;
    source: string;
    userId?: string | null;
    isAssociate?: boolean;
    suStatus?: SuProcessingStatus;
  };
  error?: string;
  statusCode: number;
}

/**
 * Storage Seam Interface
 */
export interface RosterStorageAdapter {
  isConfigured(): boolean;
  findProfile(userId: string): Promise<Profile | null>;
  findProfileByStudentId(studentId: string): Promise<Profile | null>;
  upsertProfile(userId: string, data: Partial<Profile>): Promise<Profile | null>;
  findRosterRecord(cardNumber: string): Promise<KclsuMemberRecord | null>;
  findRosterRecordByUserId(userId: string): Promise<KclsuMemberRecord | null>;
  bindRosterRecord(cardNumber: string, userId: string, memberData?: KclsuMemberRecord): Promise<void>;
  listRosterWithProfiles(): Promise<{
    source: string;
    members: RosterMemberDirectoryItem[];
    socialCount: number;
    recreationalCount: number;
  }>;
  verifyPublicPass(identifier: string): Promise<PublicPassVerificationResult>;
  upsertRosterRecords(records: KclsuMemberRecord[]): Promise<{ count: number; error?: any }>;
  updateMemberName(cardNumber: string, fullName: string): Promise<{ success: boolean; error?: string }>;
  createAssociateRecord(record: KclsuMemberRecord): Promise<{ success: boolean; member?: KclsuMemberRecord; error?: string }>;
  updateRosterMember(cardNumber: string, updates: UpdateRosterMemberInput): Promise<{ success: boolean; member?: KclsuMemberRecord; error?: string }>;
  deleteRosterMember(cardNumber: string): Promise<{ success: boolean; error?: string }>;
}

export function mapDbRowToRecord(row: any): KclsuMemberRecord & { user_id?: string | null } {
  const card = String(row.card_number || '').trim().toUpperCase();
  const isAssoc = Boolean(row.is_associate ?? isAssociateId(card));
  return {
    cardNumber: card,
    name: row.full_name,
    rawPurchaser: row.raw_purchaser || '',
    tier: row.tier,
    productName: row.product_name,
    transactionId: row.transaction_id,
    purchaseDate: row.purchase_date || '',
    isAssociate: isAssoc,
    email: row.member_email || null,
    university: row.university || null,
    suStatus: (row.su_status as SuProcessingStatus) || 'verified',
    user_id: row.user_id || null,
  };
}
