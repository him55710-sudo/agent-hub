export function studioMode() {
  return process.env.AUTOSS_STUDIO_ONLY === "1";
}

export function studioEnabled() {
  return studioMode() || process.env.AUTOSS_STUDIO_ENABLED === "1";
}

export function studioInvitesRequired() {
  return studioEnabled() && process.env.AUTOSS_STUDIO_INVITE_ONLY === "1";
}

export function studioInviteAdmin(email: unknown) {
  if (!studioInvitesRequired() || typeof email !== "string" || !email.trim()) return false;
  return (process.env.AUTOSS_STUDIO_ADMIN_EMAILS ?? "").split(",")
    .some(value => value.trim().toLowerCase() === email.trim().toLowerCase());
}

export function hostedMode() {
  return studioMode() || process.env.AUTOSS_HOSTED === "1" || process.env.VERCEL === "1";
}

export function allowedGoogleEmail(email: unknown) {
  if (typeof email !== "string") return false;
  const allowed = (process.env.AUTH_ALLOWED_EMAILS || "").split(",")
    .map(value => value.trim().toLowerCase()).filter(Boolean);
  return allowed.includes(email.trim().toLowerCase());
}

export function verifiedGoogleProfile(profile: unknown) {
  if (!profile || typeof profile !== "object") return false;
  const value = profile as { email?: unknown; email_verified?: unknown };
  return value.email_verified === true && (studioEnabled()
    ? typeof value.email === "string" && Boolean(value.email.trim())
    : allowedGoogleEmail(value.email));
}

export function googleSessionClaims<T extends { email?: unknown; autossStudio?: string; autossGoogle?: boolean }>(
  token: T, account: { provider: string; providerAccountId: string } | null | undefined, profile: unknown,
) {
  if (account?.provider === "google" && verifiedGoogleProfile(profile)) {
    if (studioEnabled()) token.autossStudio = account.providerAccountId;
    if (!studioMode() && allowedGoogleEmail((profile as { email?: unknown }).email)) token.autossGoogle = true;
    else delete token.autossGoogle;
  }
  return token;
}

export function studioOrigin(value = process.env.NEXTAUTH_URL) {
  try {
    if (!value?.trim()) return;
    const url = new URL(value);
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return;
    if (url.protocol === "https:" || url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
      return url;
  } catch { /* An invalid setting leaves Studio sign-in unavailable. */ }
}

export function googleLoginReady() {
  return Boolean(process.env.GOOGLE_CLIENT_ID?.trim() &&
    process.env.GOOGLE_CLIENT_SECRET?.trim() &&
    (process.env.NEXTAUTH_SECRET?.trim().length || 0) >= 32 &&
    (studioEnabled() ? studioOrigin() : process.env.AUTH_ALLOWED_EMAILS?.trim() && process.env.NEXTAUTH_URL?.trim()));
}

export function secureHostedCookie() {
  return studioMode() ? studioOrigin()?.protocol !== "http:" : process.env.NEXTAUTH_URL?.startsWith("https://") ?? true;
}
