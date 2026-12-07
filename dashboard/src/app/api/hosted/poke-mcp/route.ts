import { cloudPokeMcp } from "@/lib/cloud-poke-mcp";
import { pokeBusRequest } from "@/lib/poke-bus-server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function POST(request:Request) {
  if(request.headers.has('x-autoss-signature'))return pokeBusRequest(request);
  return cloudPokeMcp(request);
}
export const GET = cloudPokeMcp;
