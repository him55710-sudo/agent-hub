import { BlobPreconditionFailedError, get, list, put } from "@vercel/blob";
import { gunzipSync } from "node:zlib";
import { cloudPrefix } from "./cloud-poke-protocol";
import { callHostedGateway } from "./hosted-gateway";
export class CloudRecordConflict extends Error {}
export const cloudPokeStorage = () => process.env.AUTOSS_POKE_STORAGE === "gateway" ? "gateway" : "blob";
function scope(email: string) { return cloudPrefix(email).split("/")[1]; }
async function gateway(email: string, query: string, body?: Record<string, unknown>) {
  const value = await callHostedGateway(email, "/api/poke-server-store?scope=" + scope(email) + query,
    body ? "POST" : "GET", body ? "application/json" : undefined, Buffer.from(body ? JSON.stringify({ scope: scope(email), ...body }) : ""));
  if (value.status === 409) throw new CloudRecordConflict();
  if (value.status !== 200) throw Error("노트북 기록 연결을 확인하세요.");
  const bytes = Buffer.from(value.body, "base64");
  return JSON.parse((value.encoding === "gzip" ? gunzipSync(bytes) : bytes).toString("utf8"));
}
export async function cloudRecordRead<T>(email: string, id: string) {
  if (cloudPokeStorage() === "gateway") return (await gateway(email, "&id=" + encodeURIComponent(id))).record as { value: T; etag: string } | undefined;
  const response = await get(cloudPrefix(email) + (id === "connection" ? "connection.json" : "jobs/" + id + ".json"), { access: "private", useCache: false });
  if (response?.statusCode !== 200) return;
  if (!response.blob.etag) throw Error("Missing storage version");
  return { value: await new Response(response.stream).json() as T, etag: response.blob.etag };
}
export async function cloudRecordWrite(email: string, id: string, value: unknown, etag?: string) {
  if (cloudPokeStorage() === "gateway") { await gateway(email, "", { id, value, etag }); return; }
  try {
    await put(cloudPrefix(email) + (id === "connection" ? "connection.json" : "jobs/" + id + ".json"), JSON.stringify(value), {
      access: "private", addRandomSuffix: false, allowOverwrite: Boolean(etag), ...(etag ? { ifMatch: etag } : {}), contentType: "application/json",
    });
  } catch (error) { if (error instanceof BlobPreconditionFailedError) throw new CloudRecordConflict(); throw error; }
}
export async function cloudRecordList(email: string) {
  if (cloudPokeStorage() === "gateway") return (await gateway(email, "&op=list")).records as { id: string; uploadedAt: string }[];
  const result = await list({ prefix: cloudPrefix(email) + "jobs/", limit: 1000 });
  if (result.hasMore) throw Error("무료 서버 보관 한도에 도달했습니다.");
  return result.blobs.map(blob => ({ id: blob.pathname.split("/").at(-1)!.slice(0, -5), uploadedAt: new Date(blob.uploadedAt).toISOString() }));
}
