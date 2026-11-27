import HubWorkspace from "@/components/HubWorkspace";
import CommandCenter from "@/components/CommandCenter";
import { getConfig } from "@/lib/env";
import { hostedMode } from "@/lib/hosted-access";
import HostedWorkspace from "@/components/HostedWorkspace";

export const dynamic = "force-dynamic";

export function generateMetadata() {
  return getConfig().localDir ? { title: "autoss · 팀 워크스페이스" } : {};
}

export default function HomePage() {
  if (hostedMode()) return <HostedWorkspace />;
  return getConfig().localDir ? <HubWorkspace /> : <CommandCenter localMode={false} />;
}
