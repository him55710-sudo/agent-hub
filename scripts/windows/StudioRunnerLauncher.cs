using System;
using System.Diagnostics;
using System.IO;
using System.Text.RegularExpressions;
using System.Threading;
using System.Security.Principal;

internal static class StudioRunnerLauncher {
    [STAThread]
    private static int Main(string[] args) {
        if (args.Length != 1 || !Regex.IsMatch(args[0], "^[a-f0-9]{24}$")) return 2;
        string root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
        string script = Path.Combine(root, "Manage-StudioRunner.ps1");
        if (!File.Exists(script)) return 3;
        string pidFile = Path.Combine(root, args[0] + ".launcher.json");
        bool owns = false;
        using (var gate = new Mutex(false, "Local\\AutossStudioLauncher-" + WindowsIdentity.GetCurrent().User.Value + "-" + args[0])) {
        try {
            try { owns = gate.WaitOne(0); } catch (AbandonedMutexException) { owns = true; }
            if (!owns) return 0;
            using (var current = Process.GetCurrentProcess())
                File.WriteAllText(pidFile, "{\"pid\":" + current.Id + ",\"started\":\"" + current.StartTime.ToUniversalTime().Ticks + "\"}");
            var start = new ProcessStartInfo {
                FileName = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
                Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"" + script + "\" -Action Run -Id " + args[0] + " -DataDirectory \"" + root + "\"",
                WorkingDirectory = root,
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden
            };
            for (;;) {
                using (var child = Process.Start(start)) {
                    if (child == null) return 4;
                    child.WaitForExit();
                    if (child.ExitCode == 0) return 0;
                }
                File.WriteAllText(Path.Combine(root, args[0] + ".status.json"), "{\"state\":\"restarting\"}");
                Thread.Sleep(30000);
            }
        } catch { return 5; }
        finally { if (owns) { try { File.Delete(pidFile); } catch { } gate.ReleaseMutex(); } }
        }
    }
}
