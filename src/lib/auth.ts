import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import Resend from "next-auth/providers/resend";
import { db } from "@/db/client";
import { authPages, isPublicAuthPath } from "./authPages";
import { canSendSignInLink, linkLifetimeSeconds } from "./email/signInLimit";
import { sendSignInEmail } from "@/lib/email/sendSignInEmail";
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { users, accounts, sessions, verificationTokens } from "@/db/schema";

declare module "next-auth" {
  interface User {
    userNumber?: number | null;
  }
}

export const { handlers, auth } = NextAuth({
  adapter: DrizzleAdapter(db, {
    usersTable: users,
    accountsTable: accounts,
    sessionsTable: sessions,
    verificationTokensTable: verificationTokens,
  }),
  session: { strategy: "database" },
  logger: {
    error(error) {
      // Adapter errors can contain query parameters, including session tokens.
      console.error("Authentication failed", error.name);
    },
  },
  trustHost: true,
  providers: [
    Google,
    Resend({
      from: process.env.AUTH_EMAIL,
      maxAge: linkLifetimeSeconds,
      sendVerificationRequest: sendSignInEmail,
    }),
  ],
  pages: authPages,
  callbacks: {
    async signIn({ email, user }) {
      if (!email?.verificationRequest) return true;
      return user.email ? canSendSignInLink(user.email) : false;
    },
    session({ session, user }) {
      return {
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          image: user.image,
          userNumber: user.userNumber ?? null,
        },
        expires: new Date(session.expires).toISOString(),
      };
    },
    authorized: async ({ auth, request }) => {
      const pathname = new URL(request.url).pathname;

      // Allow unauthenticated access to public routes only
      if (isPublicAuthPath(pathname)) {
        return true;
      }

      // Require authentication for all other routes
      return (
        typeof auth?.user?.id === "string" && auth.user.id.trim().length > 0
      );
    },
  },
});
