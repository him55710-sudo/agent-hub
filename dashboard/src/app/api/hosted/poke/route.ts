import { hostedUser } from "@/lib/hosted-store";
import { answerCloudJob, cloudPokeConnection, cloudPokeReady, listCloudJobs, readCloudJob, startCloudJob } from "@/lib/cloud-poke-store";
import { cloudPokeStorage } from "@/lib/cloud-poke-storage";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const headers = { "Cache-Control": "no-store" };
export async function GET(request: Request) {
  const email = await hostedUser();
  if (!email) return new Response(null, { status: 401 });
  try {
    const id = new URL(request.url).searchParams.get("id");
    return Response.json({ ready: cloudPokeReady(email), storage: cloudPokeStorage(), connected: Boolean(await cloudPokeConnection(email)), ...(id ? { job: (await readCloudJob(email, id))?.job } : { jobs: await listCloudJobs(email) }) }, { headers });
  } catch (error) {
    console.error("Poke storage unavailable", error instanceof Error ? error.name : "unknown");
    return Response.json({ error: cloudPokeStorage() === "gateway" ? "노트북의 기록 연결에 응답이 없습니다. autoss와 원격 연결 상태를 확인하세요." : "클라우드 기록 저장소를 읽지 못했습니다. 무료 한도 또는 저장소 중지 상태를 확인하세요." }, { status: 503, headers });
  }
}
export async function POST(request: Request) {
  const email = await hostedUser();
  if (!email) return new Response(null, { status: 401 });
  if (request.headers.get("origin") !== new URL(process.env.NEXTAUTH_URL!).origin) return new Response(null, { status: 403 });
  if (Number(request.headers.get("content-length")) > 65536) return new Response(null, { status: 413 });
  const input = await request.json().catch(() => null);
  try {
    if (!input || typeof input !== "object") throw Error("요청을 확인하세요.");
    if (!await cloudPokeConnection(email)) throw Error("Poke 계정에서 서버 연결을 먼저 추가해 주세요.");
    const job = input.action === "answer" ? await answerCloudJob(email, input.id, input.text, input.decisionId) :
      input.action === "send" ? await startCloudJob(email, { id: input.id, project: input.project, prompt: input.prompt }) : undefined;
    if (!job) throw Error("요청을 확인하세요.");
    return Response.json({ job }, { status: 202, headers });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "서버 요청에 실패했습니다." }, { status: 400, headers }); }
}
