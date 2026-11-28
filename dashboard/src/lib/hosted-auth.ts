import type { NextAuthOptions, Profile } from "next-auth";
import GoogleProvider from "next-auth/providers/google";
import { allowedGoogleEmail, secureHostedCookie } from "./hosted-access";

export function verifiedGoogleProfile(profile: Profile | undefined) {
  return Boolean(profile && "email_verified" in profile && profile.email_verified === true &&
    allowedGoogleEmail(profile.email));
}

export const hostedAuthOptions: NextAuthOptions = {
  secret: process.env.NEXTAUTH_SECRET,
  useSecureCookies: secureHostedCookie(),
  providers: [GoogleProvider({
    clientId: process.env.GOOGLE_CLIENT_ID || "",
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
  })],
  session: { strategy: "jwt", maxAge: 8 * 60 * 60 },
  pages: { signIn: "/login", error: "/login" },
  callbacks: {
    signIn({ account, profile }) {
      return account?.provider === "google" && verifiedGoogleProfile(profile);
    },
    jwt({ token, account, profile }) {
      if (account?.provider === "google" && verifiedGoogleProfile(profile)) {
        token.autossGoogle = true;
      }
      return token;
    },
  },
};
