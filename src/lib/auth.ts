import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import Resend from "next-auth/providers/resend";
import { createAuthAdapter } from "./authAdapter";
import { db } from "./db";
import { authPages, isPublicAuthPath } from "./authPages";
import { sendSignInEmail } from "./email/sendSignInEmail";

declare module "next-auth" {
  interface User {
    userNumber?: number | null;
  }
}

export const { handlers, signIn, signOut, auth } = NextAuth({
  adapter: createAuthAdapter(db),
  session: { strategy: "database" },
  logger: {
    error(error) {
      // Adapter errors can contain query parameters, including session tokens.
      console.error("Authentication failed", error.name);
    },
  },
  trustHost: true,
  providers: [Google, Resend({
    from: process.env.AUTH_EMAIL,
    sendVerificationRequest: sendSignInEmail,
  })],
  pages: authPages,
  callbacks: {
    session({ session, user }) {
      return {
        user: {
          id: user.id, name: user.name, email: user.email, image: user.image,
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
      return typeof auth?.user?.id === "string" && auth.user.id.trim().length > 0;
    },
  },
});
