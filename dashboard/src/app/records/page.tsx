import { redirect } from "next/navigation";
import CommandCenter from "@/components/CommandCenter";
import { getConfig } from "@/lib/env";
export const dynamic = "force-dynamic";
export default function Records() {
  if (getConfig().localDir) redirect("/#archive/approvals");
  return <CommandCenter localMode={false} />;
}
