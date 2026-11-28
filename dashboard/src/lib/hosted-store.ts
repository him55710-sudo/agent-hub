import { BlobNotFoundError, get, head, put } from "@vercel/blob";
import { createHmac } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { getServerSession } from "next-auth";
import { allowedGoogleEmail, googleLoginReady } from "./hosted-access";
import { hostedAuthOptions } from "./hosted-auth";
import { decodeHostedSnapshot, type HostedSnapshot } from "./hosted-snapshot";

const purpose = "autoss-activity-snapshot";
const issuer = "autoss-kirio";
const secret = () => process.env.AUTOSS_DEVICE_SECRET?.trim() || "";
const key = () => new TextEncoder().encode(secret());
const path = (email: string) => "activity/" + createHmac("sha256", key()).update(email).digest("hex") + ".json";

export function hostedStorageReady() {
  return googleLoginReady() && secret().length >= 32 && Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim());
}

export async function hostedUser() {
  if (!googleLoginReady()) return;
  const email = (await getServerSession(hostedAuthOptions))?.user?.email?.trim().toLowerCase();
  return email && allowedGoogleEmail(email) ? email : undefined;
}

export function issueDeviceToken(email: string) {
  if (!hostedStorageReady() || !allowedGoogleEmail(email)) throw new Error("장치 연결을 설정해 주세요.");
  return new SignJWT({ scope: purpose }).setProtectedHeader({ alg: "HS256" }).setAudience(purpose)
    .setIssuer(issuer).setSubject(email).setIssuedAt().setExpirationTime("30d").sign(key());
}

export async function verifyDeviceToken(header: string | null) {
  if (!hostedStorageReady() || !header?.startsWith("Bearer ") || header.length > 2048) return;
  try {
    const { payload } = await jwtVerify(header.slice(7), key(), { issuer, audience: purpose, algorithms: ["HS256"] });
    if (payload.scope === purpose && payload.sub && allowedGoogleEmail(payload.sub)) return payload.sub;
  } catch { return; }
}

export async function readHostedSnapshot(email: string) {
  const value = await get(path(email), { access: "private", useCache: false });
  if (!value || value.statusCode !== 200) return;
  const snapshot = decodeHostedSnapshot(await new Response(value.stream).json());
  if (!snapshot) return;
  return { snapshot, etag: value.blob.etag };
}

export async function writeHostedSnapshot(email: string, snapshot: HostedSnapshot) {
  const pathname = path(email);
  // Use the storage metadata version for the conditional write. Read it before
  // the uncached body so concurrent replacements cannot overwrite newer data.
  const metadata = await head(pathname).catch(error => {
    if (error instanceof BlobNotFoundError) return;
    throw error;
  });
  if (metadata && !metadata.etag) throw Error("Activity blob metadata has no write version.");
  const previous = await readHostedSnapshot(email);
  if (previous && previous.snapshot.at >= snapshot.at) return false;
  if (previous && Date.parse(snapshot.at) - Date.parse(previous.snapshot.at) < 60 * 60_000) return false;
  await put(pathname, JSON.stringify(snapshot), {
    access: "private", contentType: "application/json", addRandomSuffix: false,
    allowOverwrite: Boolean(metadata), ...(metadata ? { ifMatch: metadata.etag } : {}),
  });
  return true;
}
