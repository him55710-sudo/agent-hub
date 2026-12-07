type AndroidCommand = (args: string[]) => Promise<{stdout: unknown; stderr?: unknown}>;

// Resolve the app's launcher explicitly. Monkey can hang in BlueStacks Desktop
// even when the logged-in app is already visible in a freeform window.
export async function launchAndroidApp(packageName: string, command: AndroidCommand) {
  if (!/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/.test(packageName))
    throw Error("연결된 Android 앱 패키지를 확인하세요.");
  try {
    const resolved = await command(["shell", "cmd", "package", "resolve-activity", "--brief",
      "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER", "-p", packageName]);
    const components = String(resolved.stdout).trim().split(/\r?\n/).map(line=>line.trim())
      .filter(line=>/^[A-Za-z0-9_.]+\/[A-Za-z0-9_.$]+$/.test(line));
    if (components.length !== 1 || components[0].split("/")[0] !== packageName)
      throw Error("이 앱의 시작 화면을 하나로 확인하지 못했습니다.");
    const result = await command(["shell", "am", "start", "-a", "android.intent.action.MAIN",
      "-c", "android.intent.category.LAUNCHER", "-n", components[0]]);
    if (/^\s*(?:Error(?:\s+type\s+\d+)?\s*:|Exception|SecurityException)/im.test(String(result.stdout)+"\n"+String(result.stderr||"")))
      throw Error("Android가 앱 시작을 거부했습니다.");
  } catch (cause) {
    throw Error(`Android 앱 열기 실패 · ${packageName} · 앱 시작 단계에서 멈췄습니다. 실제 대화와 발송 여부를 확인하세요.`, {cause});
  }
}
