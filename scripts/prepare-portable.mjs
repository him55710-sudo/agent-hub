import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("../", import.meta.url));
const target = mkdtempSync(join(tmpdir(), "autoss-portable-"));

const files = [
  ".gitattributes", ".gitignore", "dashboard/.gitignore", "dashboard/package.json", "dashboard/package-lock.json",
  "dashboard/next-env.d.ts", "dashboard/next.config.mjs", "dashboard/postcss.config.mjs",
  "dashboard/tailwind.config.ts", "dashboard/tsconfig.json",
  "browser-extension/README.md", "browser-extension/background.js", "browser-extension/content.js",
  "browser-extension/dom.js", "browser-extension/manifest.json", "browser-extension/popup.html", "browser-extension/popup.js",
  "scripts/windows/AgentHubLauncher.cs", "scripts/windows/Get-HubContinuity.ps1", "scripts/windows/HubSupervisor.ps1",
  "scripts/windows/Install-AgentHub.ps1", "scripts/windows/Install-HubSupervision.ps1", "scripts/windows/KirioTelegram.mjs",
  "scripts/windows/InstinctWhatsApp.mjs",
  "scripts/windows/CueDesktopBridge.cs",
  "scripts/windows/Manage-StudioRunner.ps1", "scripts/windows/StudioRunnerLauncher.cs", "scripts/studio-runner.mjs",
  "scripts/windows/ReadMessengerReplies.cs", "scripts/windows/Read-ScreenText.ps1", "scripts/windows/Register-TelegramCommands.mjs",
  "scripts/windows/Test-FreeRuntime.ps1", "scripts/windows/Test-HubSupervisor.ps1", "scripts/windows/Test-AlwaysOnHost.ps1",
  "scripts/linux/Move-HubState.mjs", "docs/SPARE_HOST_HANDOVER.md",
  "scripts/android/agenthub-input.jar", "scripts/android/agenthub-input.json", "scripts/android/SetText.java",
  "scripts/android/toolchain.json", "scripts/android/Build-InputHelper.ps1",
  "scripts/prepare-hosted.mjs", "docs/PORTABLE-SETUP.md",
];

function walk(folder, extensions) {
  for (const item of readdirSync(join(source, folder), { withFileTypes: true })) {
    const path = folder + "/" + item.name;
    if (item.name.startsWith(".") || item.isSymbolicLink()) throw Error(`Unexpected source item: ${path}`);
    if (item.isDirectory()) walk(path, extensions);
    else if (extensions.test(item.name)) files.push(path);
    else throw Error(`Unexpected file type: ${path}`);
  }
}

walk("dashboard/src", /\.(?:css|tsx?|ico)$/i);
for (const name of ["agents", "brand", "fonts", "portraits"]) {
  walk("dashboard/public/" + name, /\.(?:ico|png|jpg|webp|woff2|txt)$/i);
}

// Keep the installed owner's legacy defaults intact. Project and provider
// addresses in this export are derived from the receiving person's settings.
const replacements = {
  "dashboard/src/lib/env.ts": [
    [/export const DEFAULT_ROUNDTABLE_ID = "[^"]+";/, 'export const DEFAULT_ROUNDTABLE_ID = "";'],
    [/export const DEFAULT_REPO = "[^"]+";/, 'export const DEFAULT_REPO = "";'],
  ],
  "dashboard/src/lib/team-channels.ts": [
    [/const portable = process\.env\.NEXT_PUBLIC_AUTOSS_PORTABLE === "1";\r?\n/, ""],
    [/(NEXT_PUBLIC_AUTOSS_CUE_EMAIL) \|\| \(portable \? "" : "[^"]+"\)/, '$1 || ""'],
    [/(NEXT_PUBLIC_AUTOSS_INSTINCT_EMAIL) \|\| \(portable \? "" : "[^"]+"\)/, '$1 || ""'],
    [/(NEXT_PUBLIC_AUTOSS_TEAM_EMAIL) \|\| \(portable \? "" : "[^"]+"\)/, '$1 || ""'],
    ["Cue · Lago", "Cue"],
    ["프로젝트 배정·종합 · 결과 메일", "개별 프로젝트 참여 · 결과 메일"],
  ],
  "dashboard/src/lib/team-feed.ts": [
    [/const TEAM_NOTION_PAGE = "[^"]+";/, 'const TEAM_NOTION_PAGE = process.env.NEXT_PUBLIC_AUTOSS_NOTION_ROUNDTABLE_ID || "";'],
    [/const TEAM_NOTION_TASKS = "[^"]+";/, 'const TEAM_NOTION_TASKS = process.env.NEXT_PUBLIC_AUTOSS_NOTION_TASK_SOURCE_ID || "";'],
  ],
  "dashboard/src/lib/constants.ts": [
    [/const TEAM_NOTION_HUB = "[^"]+";/, 'const TEAM_NOTION_HUB = process.env.NEXT_PUBLIC_AUTOSS_NOTION_HUB_ID || "";'],
  ],
  "dashboard/src/lib/contest-desk.ts": [["const state:ContestState={enabled:true,", "const state:ContestState={enabled:false,"]],
  "dashboard/src/lib/notion-reader.ts": [
    ["  const [doc, tasks] = await Promise.allSettled([", '  if (!TEAM_NOTION_PAGE) return "기록할 라운드테이블을 지정하면 여기서 원문을 읽을 수 있습니다.";\n  const [doc, tasks] = await Promise.allSettled(['],
    ['    readTaskIndex(directory),', '    TEAM_NOTION_TASKS ? readTaskIndex(directory) : Promise.resolve({ tasks: readTeamFeed(directory).tasks, partial: false }),'],
  ],
  "dashboard/src/lib/team-notion.ts": [
    ['  const { client, transport } = makeClient(directory);\n  try {', '  if (!TEAM_NOTION_PAGE) {\n    service.detail = "기록할 라운드테이블을 지정하면 여기서 원문을 읽을 수 있습니다.";\n    return;\n  }\n  const { client, transport } = makeClient(directory);\n  try {'],
    ['        if (!queryTool) throw new Error("조회 기능 없음");', '        if (!TEAM_NOTION_TASKS) return readTeamFeed(directory).tasks;\n        if (!queryTool) throw new Error("조회 기능 없음");'],
  ],
  "dashboard/src/lib/cue-webhook.ts": [
    ["if (![CUE_EMAIL, TEAM_GMAIL].includes(replyFrom))", "if (!replyFrom || ![CUE_EMAIL, TEAM_GMAIL].includes(replyFrom))"],
    ["Lago · 실제 Cue", "실제 Cue"],
  ],
  "dashboard/src/lib/project-cue.ts": [["the real Lago (Cue) service", "the real Cue service"]],
  "dashboard/src/lib/project-plan.ts": [["Cue|Lago|Dot", "Cue|Dot"], ['roles.map((r) => (r === "lago" ? "cue" : r))', "roles"]],
  "dashboard/src/lib/question-inbox.ts": [["오너|현수님|owner", "오너|owner"]],
  "dashboard/src/app/api/service-control/route.ts": [[/비공개 [\w.-]+\/[\w.-]+ 저장소/, "연결한 비공개 저장소"]],
  "dashboard/src/app/api/status/route.ts": [["roundtableUrl: roundtableUrl(config.roundtableId)", 'roundtableUrl: config.roundtableId ? roundtableUrl(config.roundtableId) : ""']],
  "dashboard/src/components/CommandCenter.tsx": [
    [/status\?\.notion\.roundtableUrl \?\? "https:\/\/app\.notion\.com\/p\/[a-f0-9]+"/, "status?.notion.roundtableUrl"],
    [/runs\?\.workflowUrl \?\?\s*status\?\.github\.runsUrl \?\?\s*"https:\/\/github\.com\/[^\"]+"/, 'runs?.workflowUrl ?? status?.github.runsUrl ?? ""'],
    [/defaultRepo=\{status\?\.github\.repo \?\? "[^"]+"\}/, 'defaultRepo={status?.github.repo ?? ""}'],
  ],
  "dashboard/src/components/CodexPanel.tsx": [
    ["href={workflowUrl}", "hidden={!workflowUrl}\n            href={workflowUrl || undefined}"],
  ],
  "dashboard/src/components/CueWebhookConnection.tsx": [
    ['import { useEffect, useState } from "react";', 'import { useEffect, useState } from "react";\nimport { CUE_EMAIL, TEAM_GMAIL } from "@/lib/team-channels";'],
    [/\[replyFrom,setReplyFrom\]=useState\("[^"]+"\)/, '[replyFrom,setReplyFrom]=useState(CUE_EMAIL || TEAM_GMAIL)'],
    [/<option value="[^\"]+">Lago · Cue 전용 주소<\/option><option value="[^\"]+">Cue에 연결된 오너 Gmail<\/option>/, '{CUE_EMAIL && <option value={CUE_EMAIL}>Cue 전용 주소</option>}{TEAM_GMAIL && <option value={TEAM_GMAIL}>Cue에 연결된 팀 Gmail</option>}'],
    ['<button disabled={busy}>{busy?"저장 중…"', '<button disabled={busy || !replyFrom}>{busy?"저장 중…"'],
  ],
  "dashboard/src/components/HubWorkspace.tsx": [
    ['<button onClick={()=>setRoute("doc/"+TEAM_NOTION_HUB)}>Notion 운영 허브 열기</button>', '{TEAM_NOTION_HUB && <button onClick={()=>setRoute("doc/"+TEAM_NOTION_HUB)}>Notion 운영 허브 열기</button>}'],
  ],
  "dashboard/src/components/OperationsDesk.tsx": [[/\s*<a href="\/#doc\/[a-f0-9]+">\s*BDAI 공모전 조사 기록\s*<\/a>/, ""]],
  "dashboard/src/components/NativeServices.tsx": [[/\s*<a\s+href="https:\/\/github\.com\/[^"]+"\s+target="_blank"\s+rel="noreferrer"\s*>\s*비공개 GitHub ↗\s*<\/a>/, ""]],
  "dashboard/src/components/ProjectArchive.tsx": [
    [/m\.blockId\s*\? "https:\/\/www\.notion\.so\/[a-f0-9]+#" \+\s*m\.blockId\.replaceAll\("-", ""\)/, 'm.blockId && feed?.document?.url\n          ? feed.document.url.split("#")[0] + "#" + m.blockId.replaceAll("-", "")'],
  ],
  "dashboard/src/components/QuestionInbox.tsx": [[/\s*<a\s+className="question-link"\s+download\s+href="\/autoss-mobile-contacts\.vcf"\s*>[^<]+<\/a>/, ""]],
  "dashboard/src/components/TeamDashboard.tsx": [
    [/const ROUND_TABLE = "[^\"]+";/, 'const ROUND_TABLE = process.env.NEXT_PUBLIC_AUTOSS_NOTION_ROUNDTABLE_ID ? "https://app.notion.com/p/" + process.env.NEXT_PUBLIC_AUTOSS_NOTION_ROUNDTABLE_ID : "";'],
    [/const TASKS_DATABASE = "[^\"]+";/, 'const TASKS_DATABASE = process.env.NEXT_PUBLIC_AUTOSS_NOTION_TASK_PAGE_ID ? "https://app.notion.com/p/" + process.env.NEXT_PUBLIC_AUTOSS_NOTION_TASK_PAGE_ID : "";'],
    [/<a href=\{ROUND_TABLE\}[^>]*>Notion 라운드테이블 원본 열기 ↗<\/a>/, "{ROUND_TABLE && $&}"],
    ['<a href={ROUND_TABLE} target="_blank" rel="noreferrer">Notion 라운드테이블 ↗</a>', '{ROUND_TABLE && <a href={ROUND_TABLE} target="_blank" rel="noreferrer">Notion 라운드테이블 ↗</a>}'],
    ['<a href={TASKS_DATABASE} target="_blank" rel="noreferrer">Notion 작업 DB ↗</a>', '{TASKS_DATABASE && <a href={TASKS_DATABASE} target="_blank" rel="noreferrer">Notion 작업 DB ↗</a>}'],
  ],
  "dashboard/src/components/WorkDesk.tsx": [[/\s*· Lago/g, ""]],
  "dashboard/package.json": [[/    "test": "[^"]+",\r?\n/, ""]],
};

const privateIdentity = /[\w.+-]+@[a-z0-9.-]+\.[a-z]{2,}|\blago\b|\b(?:him55710|lago366|wdnkni|limhyeonsu2)\b|임현수|현수님|(?:421f4aa1|306f4aa1|313f4aa1|425f4aa1)[-a-f0-9]{24,}|autoss-mobile-contacts\.vcf/i;
const privateCredential = /(?:ghp_[a-z0-9]{30,}|github_pat_[a-z0-9_]{40,}|ntn_[a-z0-9]{30,}|(?:-----BEGIN [A-Z ]*PRIVATE KEY-----))/i;
function write(path, contents) {
  if (privateIdentity.test(contents) || privateCredential.test(contents)) {
    throw Error(`Account detail found in export candidate: ${path}`);
  }
  mkdirSync(dirname(join(target, path)), { recursive: true });
  writeFileSync(join(target, path), contents, { flag: "wx" });
}

for (const file of files) {
  if (/\.(ico|png|jpg|webp|woff2|jar)$/i.test(file) || file === "dashboard/public/fonts/Pretendard-LICENSE.txt") {
    mkdirSync(dirname(join(target, file)), { recursive: true });
    copyFileSync(join(source, file), join(target, file));
    continue;
  }
  let contents = readFileSync(join(source, file), "utf8");
  const rules = replacements[file];
  if (rules) contents = contents.replaceAll("\r\n", "\n");
  for (const [before, after] of rules ?? []) {
    if (typeof before === "string" ? !contents.includes(before) : !new RegExp(before).test(contents)) {
      throw Error(`Review changed portability rule in ${file}: ${before}`);
    }
    contents = contents.replace(before, after);
  }
  write(file, contents);
}

const guide = readFileSync(join(source, "docs/PORTABLE-SETUP.md"), "utf8");
for (const file of ["README.md", "SETUP.md", "WINDOWS.md", "dashboard/README.md"]) write(file, guide);
for (const folder of ["bots", "contests"]) write(folder + "/.gitkeep", "");
write("dashboard/.env.example", [
  "NEXT_PUBLIC_AUTOSS_PORTABLE=1", "NEXT_PUBLIC_AUTOSS_TEAM_EMAIL=", "NEXT_PUBLIC_AUTOSS_CUE_EMAIL=", "NEXT_PUBLIC_AUTOSS_INSTINCT_EMAIL=",
  "NEXT_PUBLIC_AUTOSS_NOTION_ROUNDTABLE_ID=", "NEXT_PUBLIC_AUTOSS_NOTION_TASK_SOURCE_ID=", "NEXT_PUBLIC_AUTOSS_NOTION_TASK_PAGE_ID=",
  "NEXT_PUBLIC_AUTOSS_NOTION_HUB_ID=", "NOTION_ROUNDTABLE_ID=", "NOTION_TOKEN=", "POKE_API_KEY=", "GITHUB_TOKEN=", "GITHUB_REPO=",
  "DASHBOARD_PASSCODE=", "AUTOSS_HOSTED=", "NEXTAUTH_URL=", "NEXTAUTH_SECRET=", "AUTH_ALLOWED_EMAILS=", "GOOGLE_CLIENT_ID=",
  "GOOGLE_CLIENT_SECRET=", "AUTOSS_DEVICE_SECRET=", "BLOB_READ_WRITE_TOKEN=", "",
].join("\n"));
console.log(target);
