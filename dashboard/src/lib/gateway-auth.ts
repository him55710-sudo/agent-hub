import { createHmac, timingSafeEqual } from "node:crypto";
export function gatewaySignature(key: string, time: string, nonce: string, body: Uint8Array) {
  return createHmac("sha256",key).update(time+"\n"+nonce+"\n").update(body).digest("hex");
}
export function validGatewaySignature(key: string, time: string, nonce: string, signature: string, body: Uint8Array, now=Date.now()) {
  if (!/^\d{13}$/.test(time) || Math.abs(now-Number(time))>60000 || !/^[a-f0-9-]{36}$/.test(nonce) ||
    !/^[a-f0-9]{64}$/.test(signature)) return false;
  return timingSafeEqual(Buffer.from(signature,"hex"),Buffer.from(gatewaySignature(key,time,nonce,body),"hex"));
}
