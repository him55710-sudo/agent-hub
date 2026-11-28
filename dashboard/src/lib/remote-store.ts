import { get, put, list, del } from "@vercel/blob";
import { createHmac, randomUUID, randomBytes } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { allowedGoogleEmail } from "./hosted-access";
import { hostedStorageReady } from "./hosted-store";
import { remoteId, type RemoteCommand, type RemoteResult } from "./remote-protocol";

type Device = { id: string; paired: number };
type Heartbeat = { at: number };
const key = () => new TextEncoder().encode(process.env.AUTOSS_DEVICE_SECRET?.trim());
const scope = "autoss-remote-workspace";
const prefix = (email: string) => "remote/" + createHmac("sha256", key()).update(email).digest("hex") + "/";
async function read<T>(path: string): Promise<T | undefined> {
  const response = await get(path, { access: "private", useCache: false });
  if (response?.statusCode !== 200) return;
  return new Response(response.stream).json();
}
async function write(path: string, value: unknown) {
  await put(path, JSON.stringify(value), {
    access: "private", addRandomSuffix: false, allowOverwrite: true, contentType: "application/json",
  });
}
export async function pairRemote(email: string) {
  if (!hostedStorageReady() || !allowedGoogleEmail(email)) throw Error("장치 연결 설정을 확인하세요.");
  const device: Device = { id: randomUUID(), paired: Date.now() };
  await write(prefix(email) + "device.json", device);
  const token = await new SignJWT({ scope, device: device.id }).setProtectedHeader({ alg: "HS256" })
    .setAudience(scope).setIssuer("autoss").setSubject(email).setIssuedAt().setExpirationTime("30d").sign(key());
  const code = randomBytes(9).toString("hex");
  const expires = Date.now() + 5 * 60_000;
  await write(pairPath(code), {token,device:device.id,email,expires});
  return { code, expires };
}
const pairPath = (code: string) => "remote-pairings/" + createHmac("sha256",key()).update(code).digest("hex") + ".json";
export async function exchangeRemoteCode(code: string) {
  if (!/^[a-f0-9]{18}$/.test(code)) return;
  const path = pairPath(code);
  const response = await get(path,{access:"private",useCache:false});
  if (!response || response.statusCode !== 200) return;
  const value = await new Response(response.stream).json();
  if (value.used || value.expires < Date.now() || !response.blob.etag) return;
  const current = await read<Device>(prefix(value.email)+"device.json");
  if (current?.id !== value.device) return;
  // Only one PC can consume a pairing code, including concurrent requests.
  try {
    await put(path,JSON.stringify({used:true,expires:value.expires}),{access:"private",addRandomSuffix:false,
      allowOverwrite:true,ifMatch:response.blob.etag,contentType:"application/json"});
  } catch { return; }
  return {origin:new URL(process.env.NEXTAUTH_URL!).origin,token:value.token,device:value.device};
}
export async function remoteDevice(header: string | null) {
  if (!header?.startsWith("Bearer ") || header.length > 2048 || !hostedStorageReady()) return;
  try {
    const { payload } = await jwtVerify(header.slice(7), key(), { algorithms: ["HS256"], audience: scope, issuer: "autoss" });
    if (!allowedGoogleEmail(payload.sub) || payload.scope !== scope || !remoteId(payload.device)) return;
    const device = await read<Device>(prefix(payload.sub!) + "device.json");
    if (device?.id === payload.device) return { email: payload.sub!, id: device.id };
  } catch { return; }
}
export async function remoteStatus(email: string) {
  const device = await read<Device>(prefix(email) + "device.json");
  const heartbeat = device && await read<Heartbeat>(prefix(email) + device.id + "/heartbeat.json");
  return { paired: Boolean(device), online: Boolean(heartbeat && Date.now() - heartbeat.at < 45_000),
    lastSeen: heartbeat?.at };
}
export async function enqueueRemote(email: string, input: Omit<RemoteCommand, "device">) {
  const device = await read<Device>(prefix(email) + "device.json");
  if (!device) throw Error("PC 연결이 필요합니다.");
  const root = prefix(email) + device.id + "/";
  const heartbeat = await read<Heartbeat>(root + "heartbeat.json");
  if (!heartbeat || Date.now() - heartbeat.at > 45_000) throw Error("연결된 PC가 오프라인입니다. PC에서 autoss를 실행해 주세요.");
  const pending = await list({ prefix: root + "queue/", limit: 100 });
  if (pending.blobs.length >= 100) throw Error("PC가 앞선 요청을 처리 중입니다. 잠시 후 다시 시도해 주세요.");
  const command: RemoteCommand = { ...input, device: device.id };
  await write(root + "queue/" + input.id + ".json", command);
  return { root, command };
}
export const readRemoteResult = (root: string, id: string) => read<RemoteResult>(root + "results/" + id + ".json");
export async function pollRemote(email: string, device: string) {
  const root = prefix(email) + device + "/";
  await write(root + "heartbeat.json", { at: Date.now() });
  const pending = await list({ prefix: root + "queue/", limit: 32 });
  const commands = await Promise.all(pending.blobs.map(blob => read<RemoteCommand>(blob.pathname)));
  // Bound storage for transport copies. The original conversation and approvals remain on the PC.
  const old = await list({ prefix: root + "results/", limit: 100 });
  const expired = old.blobs.filter(blob => Date.now() - new Date(blob.uploadedAt).getTime() > 24 * 60 * 60_000);
  if (expired.length) await del(expired.map(blob => blob.pathname));
  return commands.filter((command): command is RemoteCommand => Boolean(command && command.device === device));
}
export async function finishRemote(email: string, device: string, result: RemoteResult) {
  const root = prefix(email) + device + "/";
  if (!remoteId(result.id)) throw Error("Invalid request");
  const command = await read<RemoteCommand>(root + "queue/" + result.id + ".json");
  if (!command || command.device !== device) return;
  await write(root + "results/" + result.id + ".json", result);
  await del(root + "queue/" + result.id + ".json");
}
