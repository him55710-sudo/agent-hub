using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Security.Principal;
using System.Threading;
using System.Windows.Forms;

internal static class AgentHubLauncher
{
    private const string Port = "39217";
    private const string Address = "http://127.0.0.1:" + Port;
    private static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    private static readonly string Node = Path.Combine(Root, "runtime", "node-v24.22.3-win-x64", "node.exe");
    private static readonly string PidFile = Path.Combine(Root, "server.pid");

    [STAThread]
    private static int Main(string[] args)
    {
        bool background = args.Length == 1 && args[0] == "--background";
        try
        {
            using (var mutex = new Mutex(false, @"Local\AgentHub-" + WindowsIdentity.GetCurrent().User.Value))
            {
                try
                {
                    if (!mutex.WaitOne(TimeSpan.FromSeconds(40))) throw new IOException("다른 창에서 Agent Hub를 시작하고 있습니다.");
                }
                catch (AbandonedMutexException) { }

                try
                {
                    if (args.Length == 1 && args[0] == "--stop")
                    {
                        StopOwnedServer();
                        return 0;
                    }

                    if (!IsReady()) StartServer();
                    if (!background)
                        Process.Start(new ProcessStartInfo(Address + "/#command") { UseShellExecute = true });
                    return 0;
                }
                finally { mutex.ReleaseMutex(); }
            }
        }
        catch (Exception error)
        {
            if (background)
            {
                try
                {
                    string reports = Path.Combine(Root, "ops", "reports");
                    Directory.CreateDirectory(reports);
                    string day = DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
                    File.AppendAllText(Path.Combine(reports, "launcher-" + day + ".log"),
                        DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture) + " " + error.GetType().Name + " " + error.Message + Environment.NewLine);
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
            else MessageBox.Show(error.Message, "Agent Hub", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    private static bool IsReady()
    {
        try
        {
            var request = (HttpWebRequest)WebRequest.Create(Address + "/api/status");
            request.Proxy = null;
            request.Timeout = 10000;
            request.ReadWriteTimeout = 10000;
            request.AllowAutoRedirect = false;
            using (var response = (HttpWebResponse)request.GetResponse())
            using (var reader = new StreamReader(response.GetResponseStream()))
            {
                var buffer = new char[256];
                int count = reader.ReadBlock(buffer, 0, buffer.Length);
                return response.StatusCode == HttpStatusCode.OK &&
                    new string(buffer, 0, count).Contains("\"localMode\":true");
            }
        }
        catch (WebException) { return false; }
        catch (IOException) { return false; }
    }

    private static void StartServer()
    {
        // A slow server still owns its port and pending deliveries. Never
        // replace its identity with a second process that cannot bind.
        if (HasOwnedServer()) throw new IOException("Agent Hub가 실행 중이지만 응답이 늦습니다. 기존 작업은 유지하고 있습니다. 잠시 후 다시 확인하세요.");
        string activeRelease = File.ReadAllText(Path.Combine(Root, "active-release.txt")).Trim();
        Guid releaseId;
        if (!Guid.TryParseExact(activeRelease, "N", out releaseId)) throw new IOException("설치 정보를 읽을 수 없습니다.");

        string dashboard = Path.Combine(Root, "releases", activeRelease, "dashboard");
        string next = Path.Combine(dashboard, "node_modules", "next", "dist", "bin", "next");
        if (!File.Exists(Node) || !File.Exists(next) || !File.Exists(Path.Combine(dashboard, ".next", "BUILD_ID")))
            throw new IOException("설치 파일이 빠져 있습니다. 설치 폴더의 WINDOWS.md를 확인하세요.");

        var start = new ProcessStartInfo(Node, "\"" + next + "\" start --hostname 127.0.0.1 --port " + Port)
        {
            WorkingDirectory = dashboard,
            UseShellExecute = false,
            CreateNoWindow = true,
            WindowStyle = ProcessWindowStyle.Hidden,
        };
        ConfigureServerEnvironment(start);

        using (var server = Process.Start(start))
        {
            long startTicks = 0;
            try
            {
                startTicks = server.StartTime.ToUniversalTime().Ticks;
                File.WriteAllLines(PidFile, new[] {
                    server.Id.ToString(CultureInfo.InvariantCulture),
                    startTicks.ToString(CultureInfo.InvariantCulture),
                });
                var timer = Stopwatch.StartNew();
                while (timer.Elapsed < TimeSpan.FromSeconds(90) && !server.HasExited)
                {
                    if (IsReady()) return;
                    Thread.Sleep(150);
                }
                throw new IOException("Agent Hub를 시작하지 못했습니다. 39217번 포트와 설치 파일을 확인하세요.");
            }
            catch
            {
                if (!server.HasExited) server.Kill();
                DeleteOwnedIdentity(server.Id, startTicks);
                throw;
            }
        }
    }

    private static bool HasOwnedServer()
    {
        if (!File.Exists(PidFile)) return false;
        string[] identity = File.ReadAllLines(PidFile);
        int pid; long ticks;
        if (identity.Length != 2 || !int.TryParse(identity[0], out pid) || !long.TryParse(identity[1], out ticks)) return false;
        try
        {
            using (var server = Process.GetProcessById(pid))
                return server.StartTime.ToUniversalTime().Ticks == ticks &&
                    String.Equals(server.MainModule.FileName, Node, StringComparison.OrdinalIgnoreCase);
        }
        catch (ArgumentException) { return false; }
    }

    private static void DeleteOwnedIdentity(int pid, long startTicks)
    {
        if (!File.Exists(PidFile)) return;
        string[] identity = File.ReadAllLines(PidFile);
        if (identity.Length == 2 && identity[0] == pid.ToString(CultureInfo.InvariantCulture) &&
            identity[1] == startTicks.ToString(CultureInfo.InvariantCulture))
            File.Delete(PidFile);
    }

    private static void ConfigureServerEnvironment(ProcessStartInfo start)
    {
        start.EnvironmentVariables["AGENT_HUB_LOCAL_DIR"] = Path.Combine(Root, "data");
        start.EnvironmentVariables["AGENT_HUB_LOCAL_PORT"] = Port;
        start.EnvironmentVariables["NEXT_TELEMETRY_DISABLED"] = "1";
        start.EnvironmentVariables.Remove("NODE_OPTIONS");
        // This switch is only for isolated source previews, never an installed runtime.
        start.EnvironmentVariables.Remove("AGENT_HUB_OFFLINE_PREVIEW");
    }

    private static void StopOwnedServer()
    {
        if (!File.Exists(PidFile)) return;
        string[] identity = File.ReadAllLines(PidFile);
        int pid;
        long ticks;
        if (identity.Length == 2 && int.TryParse(identity[0], out pid) && long.TryParse(identity[1], out ticks))
        {
            try
            {
                using (var server = Process.GetProcessById(pid))
                {
                    if (server.StartTime.ToUniversalTime().Ticks == ticks &&
                        String.Equals(server.MainModule.FileName, Node, StringComparison.OrdinalIgnoreCase))
                    {
                        server.Kill();
                        if (!server.WaitForExit(5000)) throw new IOException("Agent Hub 프로세스가 종료되지 않았습니다.");
                    }
                }
            }
            catch (ArgumentException) { }
        }
        File.Delete(PidFile);
    }
}
