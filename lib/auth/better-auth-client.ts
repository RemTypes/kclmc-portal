/**
 * Better Auth Client SDK Instance
 * 
 * Provides type-safe React client hooks and authentication methods for:
 * - Email & Password authentication
 * - 1-Click Magic Link sign-in
 * - Two-Factor Authentication (TOTP verification & setup)
 * - Password resets
 */

import { createAuthClient } from "better-auth/client";
import { magicLinkClient } from "better-auth/client/plugins";
import { getSiteUrl } from "@/config/club.config";

export const authClient = createAuthClient({
  baseURL:
    process.env.NEXT_PUBLIC_APP_URL ||
    (typeof window !== "undefined"
      ? window.location.origin
      : getSiteUrl()),
  plugins: [
    magicLinkClient(),
  ],
});

export const {
  signIn,
  signUp,
  signOut,
  useSession,
  magicLink,
  resetPassword,
  requestPasswordReset,
} = authClient;
