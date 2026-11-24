import HubWorkspace from "@/components/HubWorkspace";
import CommandCenter from "@/components/CommandCenter";
import { getConfig } from "@/lib/env";

export const dynamic = "force-dynamic";

export function generateMetadata() {
  return getConfig().localDir ? { title: "autoss · 팀 워크스페이스" } : {};
}

export default function HomePage() {
  return getConfig().localDir ? <HubWorkspace /> : <CommandCenter localMode={false} />;
}
