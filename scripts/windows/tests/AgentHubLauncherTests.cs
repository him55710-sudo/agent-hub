using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;

internal static class LauncherTests
{
    static object Call(string name, params object[] args)
    {
        return typeof(AgentHubLauncher).GetMethod(name, BindingFlags.NonPublic | BindingFlags.Static).Invoke(null, args);
    }
    static void Assert(bool value, string reason) { if (!value) throw new Exception(reason); }
    public static int Main()
    {
        try { return Run(); }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.GetType().FullName);
            Console.Error.WriteLine(error.Message);
            if (error.InnerException != null) Console.Error.WriteLine(error.InnerException.Message);
            return 1;
        }
    }
    private static int Run()
    {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        string node = Path.Combine(root, "runtime", "node-v24.22.3-win-x64", "node.exe");
        string pidFile = Path.Combine(root, "server.pid");
        using (var child = Process.Start(new ProcessStartInfo(node, "-e \"setInterval(()=>{},1000)\"")
            { UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden }))
        {
            try
            {
                long ticks = child.StartTime.ToUniversalTime().Ticks;
                string[] identity = { child.Id.ToString(), ticks.ToString() };
                File.WriteAllLines(pidFile, identity);
                Assert((bool)Call("HasOwnedServer"), "The owned live process must be recognized");
                string before = File.ReadAllText(pidFile);
                bool refused = false;
                try { Call("StartServer"); }
                catch (TargetInvocationException e) { refused = e.InnerException is IOException && e.InnerException.Message.Contains("실행 중"); }
                Assert(refused && !child.HasExited && File.ReadAllText(pidFile) == before,
                    "A nonresponsive owned server must not be replaced or lose its identity");
                File.WriteAllLines(pidFile, new[] { child.Id.ToString(), (ticks + 1).ToString() });
                Assert(!(bool)Call("HasOwnedServer"), "A reused PID with a different start time is not owned");
                Call("DeleteOwnedIdentity", child.Id, ticks);
                Assert(File.Exists(pidFile), "Cleanup must preserve another process identity");
                File.WriteAllLines(pidFile, identity);
                Call("DeleteOwnedIdentity", child.Id, ticks);
                Assert(!File.Exists(pidFile), "Cleanup removes only its exact identity");
                File.WriteAllText(pidFile, "malformed");
                Assert(!(bool)Call("HasOwnedServer"), "Malformed identity must not match");
                Console.WriteLine("PASS: owned process, slow startup, PID reuse, selective cleanup, malformed identity");
                return 0;
            }
            finally
            {
                if (!child.HasExited) { child.Kill(); child.WaitForExit(5000); }
                if (File.Exists(pidFile)) File.Delete(pidFile);
            }
        }
    }
}
