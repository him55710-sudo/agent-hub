import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("../dashboard/", import.meta.url));
const target = mkdtempSync(join(tmpdir(), "autoss-hosted-"));

// Deployment only includes the cloud dashboard and its dependencies. The desktop
// application, personal contact card, service adapters, and live data stay out.
const files = [
  "package.json", "package-lock.json", "next-env.d.ts", "next.config.mjs", "postcss.config.mjs",
  "tailwind.config.ts", "tsconfig.json",
  "src/middleware.ts", "src/app/layout.tsx", "src/app/globals.css",
  "src/app/api/auth/[...nextauth]/route.ts", "src/app/api/hosted/pair/route.ts",
  "src/app/api/hosted/push/route.ts",
  "src/components/GoogleLogin.tsx",
  "src/components/HostedWorkspace.tsx", "src/components/PairDevice.tsx",
  "src/lib/hosted-access.ts", "src/lib/hosted-auth.ts", "src/lib/hosted-store.ts",
  "src/lib/hosted-snapshot.ts", "src/lib/auth.ts", "public/brand/autoss.webp",
];
for (const file of files) {
  const dest = join(target, file);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(join(source, file), dest);
}

writeFileSync(join(target, "src/app/page.tsx"), `import HostedWorkspace from "@/components/HostedWorkspace";
export const dynamic = "force-dynamic";
export default function Page() { return <HostedWorkspace />; }
`);
mkdirSync(join(target, "src/app/login"), { recursive: true });
writeFileSync(join(target, "src/app/login/page.tsx"), `import GoogleLogin from "@/components/GoogleLogin";
import { googleLoginReady } from "@/lib/hosted-access";
export const dynamic = "force-dynamic";
export default function LoginPage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-5 text-slate-100">
      <section className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-800 bg-slate-900 p-6">
        <h1 className="text-xl font-semibold">AUTOSS · Kirio</h1>
        <p className="text-sm text-slate-300">초대받은 Google 계정으로 접속하세요.</p>
        <GoogleLogin ready={googleLoginReady()} />
      </section>
    </main>
  );
}
`);
console.log(target);
