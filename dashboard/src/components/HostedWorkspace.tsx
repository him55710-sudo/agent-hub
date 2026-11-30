import { redirect } from "next/navigation";
import { hostedUser } from "@/lib/hosted-store";
import HubWorkspace from "./HubWorkspace";

export default async function HostedWorkspace() {
  const email = await hostedUser();
  if (!email) redirect("/login");
  return <HubWorkspace remoteAccount={email}/>;
}