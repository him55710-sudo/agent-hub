import { createHmac, randomUUID } from "node:crypto";
import { validGatewaySignature, gatewaySignature } from "./gateway-auth";
export const pokeBridgePath = "/api/hosted/poke-mcp";
const purposeKey = (key:string) => createHmac("sha256",key).update("autoss-poke-bus-v1").digest("hex");
export function pokeBridgeHeaders(key:string,body:Uint8Array,now=Date.now()) {
  const time=String(now),nonce=randomUUID();
  return {"Content-Type":"application/json","X-Autoss-Time":time,"X-Autoss-Nonce":nonce,
    "X-Autoss-Signature":gatewaySignature(purposeKey(key),time,nonce,body)};
}
export function validPokeBridge(request:Request,body:Uint8Array,key:string,now=Date.now()) {
  return /^[a-f0-9]{64}$/.test(key) && !request.headers.get("origin") && validGatewaySignature(purposeKey(key),
    request.headers.get("x-autoss-time")||"",request.headers.get("x-autoss-nonce")||"",request.headers.get("x-autoss-signature")||"",body,now);
}
