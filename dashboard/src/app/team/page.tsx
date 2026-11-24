import { notFound, redirect } from "next/navigation";
import { getConfig } from "@/lib/env";

export const dynamic = "force-dynamic";
export const metadata = { title: "팀 메시지·현황 · autoss" };

export default async function TeamPage({
  searchParams,
}: {
  searchParams: Promise<{ notion?: string }>;
}) {
  if (!getConfig().localDir) notFound();
  const { notion } = await searchParams;
  redirect(
    notion
      ? "/?notion=" +
          (notion === "connected" ? "connected" : "retry") +
          "#archive/connections"
      : "/#archive/records",
  );
}
