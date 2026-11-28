export function hostedMode() {
  return process.env.AUTOSS_HOSTED === "1" || process.env.VERCEL === "1";
}

export function allowedGoogleEmail(email: unknown) {
  if (typeof email !== "string") return false;
  const allowed = (process.env.AUTH_ALLOWED_EMAILS || "").split(",")
    .map(value => value.trim().toLowerCase()).filter(Boolean);
  return allowed.includes(email.trim().toLowerCase());
}

export function googleLoginReady() {
  return Boolean(process.env.GOOGLE_CLIENT_ID?.trim() &&
    process.env.GOOGLE_CLIENT_SECRET?.trim() &&
    (process.env.NEXTAUTH_SECRET?.trim().length || 0) >= 32 &&
    process.env.AUTH_ALLOWED_EMAILS?.trim() && process.env.NEXTAUTH_URL?.trim());
}

export function secureHostedCookie() {
  return process.env.NEXTAUTH_URL?.startsWith("https://") ?? true;
}
