import { notFound } from "next/navigation";
import StudioWorkspace from "@/components/StudioWorkspace";
import { studioEnabled } from "@/lib/hosted-access";
import { studioPageAccess } from "@/lib/studio-page-access";
import "./studio.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "AUTOSS Studio · 나의 에이전트 팀" };

export default async function StudioPage() {
  if (!studioEnabled()) notFound();
  const { admin } = await studioPageAccess();
  return <StudioWorkspace inviteAdmin={admin} />;
}
