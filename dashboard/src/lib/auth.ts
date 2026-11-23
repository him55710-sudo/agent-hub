export const SESSION_COOKIE = "agent_hub_session";

/**
 * 접속 코드는 쿠키에 원문으로 두지 않고 SHA-256 해시만 저장합니다.
 * 미들웨어(edge)와 route handler(양쪽 모두)에서 같은 구현을 씁니다.
 */
export async function passcodeHash(passcode: string): Promise<string> {
  const bytes = new TextEncoder().encode(passcode);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function verifyPasscodeCookie(
  cookieValue: string | undefined,
  passcode: string | undefined,
): Promise<boolean> {
  if (!passcode) return true; // 접속 코드 미설정 = 로컬 전용
  if (!cookieValue) return false;
  const expected = await passcodeHash(passcode);
  if (cookieValue.length !== expected.length) return false;
  // 길이를 맞춘 뒤 상수 시간 비교
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) {
    diff |= cookieValue.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}
