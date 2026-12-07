import { notFound } from "next/navigation";
import StudioInvite from "@/components/StudioInvite";
import { studioInvitesRequired } from "@/lib/hosted-access";
import { studioPageAccess } from "@/lib/studio-page-access";
import "../studio.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "AUTOSS Studio · 초대권", robots: { index: false, follow: false } };

export default async function StudioInvitePage() {
  if (!studioInvitesRequired()) notFound();
  const { admin } = await studioPageAccess(true);
  return <StudioInvite admin={admin} />;
}
