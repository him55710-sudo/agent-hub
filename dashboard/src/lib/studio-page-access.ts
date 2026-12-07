import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { NextRequest } from "next/server";
import { studioInvitesRequired, studioOrigin } from "./hosted-access";
import { studioAdmitted, studioIdentity } from "./studio-http";
import { isStudioError } from "./studio-store";

export async function studioPageAccess(invitePage = false) {
  if (!studioInvitesRequired()) return { admin: false };
  const origin = studioOrigin();
  if (!origin) redirect("/login");
  const incoming = await headers();
  const request = new NextRequest(new URL("/studio", origin), {
    headers: { cookie: incoming.get("cookie") ?? "" },
  });
  const identity = await studioIdentity(request).catch((error: unknown) => {
    if (isStudioError(error) && error.status === 401) redirect("/login");
    throw error;
  });
  const admitted = studioAdmitted(identity);
  if (!invitePage && !admitted) redirect("/studio/invite");
  if (invitePage && admitted && !identity.admin) redirect("/studio");
  return identity;
}
