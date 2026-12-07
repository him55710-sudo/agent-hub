import type { NextAuthOptions } from "next-auth";
import GoogleProvider from "next-auth/providers/google";
import { googleSessionClaims, secureHostedCookie, verifiedGoogleProfile } from "./hosted-access";
export { verifiedGoogleProfile } from "./hosted-access";

export const hostedAuthOptions: NextAuthOptions = {
  secret: process.env.NEXTAUTH_SECRET,
  useSecureCookies: secureHostedCookie(),
  providers: [GoogleProvider({
    clientId: process.env.GOOGLE_CLIENT_ID || "",
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
    authorization: { params: { scope: "openid email profile" } },
  })],
  session: { strategy: "jwt", maxAge: 8 * 60 * 60 },
  pages: { signIn: "/login", error: "/login" },
  callbacks: {
    signIn({ account, profile }) {
      return account?.provider === "google" && verifiedGoogleProfile(profile);
    },
    jwt({ token, account, profile }) {
      return googleSessionClaims(token, account, profile);
    },
  },
};
