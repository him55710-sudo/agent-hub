using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows.Automation;

// Read only the message list of the selected agent conversation in the user's
// official client. This helper does not focus windows, type, or read drafts.
internal static class ReadMessengerReplies
{
    private delegate bool WindowCallback(IntPtr hwnd, IntPtr unused);
    [DllImport("user32.dll")] private static extern bool EnumWindows(WindowCallback callback, IntPtr unused);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern int GetWindowThreadProcessId(IntPtr hwnd, out int pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hwnd, StringBuilder title, int size);

    private static Condition Named(params string[] names)
    {
        var conditions = names.Select(n => (Condition)new PropertyCondition(AutomationElement.NameProperty, n)).ToArray();
        return conditions.Length == 1 ? conditions[0] : new OrCondition(conditions);
    }
    private static Condition Kind(ControlType type) { return new PropertyCondition(AutomationElement.ControlTypeProperty, type); }
    private static string Value(AutomationElement item)
    {
        object pattern;
        return item != null && item.TryGetCurrentPattern(ValuePattern.Pattern, out pattern)
            ? ((ValuePattern)pattern).Current.Value ?? "" : "";
    }
    private static string Field(AutomationElement row, params string[] names)
    {
        return Value(row.FindFirst(TreeScope.Children, Named(names)));
    }
    private static string Title(IntPtr hwnd)
    {
        var title = new StringBuilder(512);
        GetWindowText(hwnd, title, title.Capacity);
        return title.ToString().Trim('\u200e','\u200f',' ');
    }
    private static readonly List<object> Rows = new List<object>();
    internal static bool IsTelegramTitle(string title, string agent)
    {
        // Telegram adds unread/account counts around the selected chat title.
        // Keep the chat name exact; do not match another chat mentioning it.
        return Regex.IsMatch(title.Trim('\u200e','\u200f',' '),
            @"^(?:\(\d+\)\s*)?[\u200e\u200f]*" + Regex.Escape(agent) + @"(?:\s*[-–]\s*\(\d+\))?$");
    }
    private static void Add(string body, string stamp)
    {
        if (String.IsNullOrWhiteSpace(body) || body.Length > 32000 || String.IsNullOrWhiteSpace(stamp)) return;
        Rows.Add(new { body = body.Trim(), stamp = stamp.Trim() });
    }
    private static bool Telegram(AutomationElement root, string senderName, string requestId)
    {
        var list = root.FindFirst(TreeScope.Descendants, new AndCondition(Kind(ControlType.List), Named("메시지","Messages")));
        if (list == null) return false;
        string date = "";
        foreach (AutomationElement row in list.FindAll(TreeScope.Children, Condition.TrueCondition))
        {
            if (row.Current.ControlType != ControlType.ListItem)
            {
                if (Regex.IsMatch(row.Current.Name, @"\d{4}")) date = row.Current.Name;
                continue;
            }
            var sender = Field(row, "보낸 사람", "Sender", "From");
            var direction = Field(row, "전송 상태", "Status", "Delivery status");
            if (sender != senderName || (direction != "받음" && direction != "Received")) continue;
            var message = Field(row, "메시지", "Message");
            if (requestId != null && message.IndexOf(requestId, StringComparison.OrdinalIgnoreCase) < 0) continue;
            Add(message, date + " " + Field(row, "시간", "Time"));
        }
        return true;
    }
    private static bool IsWhatsApp(AutomationElement doc, AutomationElement window)
    {
        string url = Value(doc);
        if (String.IsNullOrEmpty(url)) url = Value(window.FindFirst(TreeScope.Descendants,
            new AndCondition(Kind(ControlType.Edit), Named("주소 및 검색창", "Address and search bar"))));
        if (!url.Contains("://")) url = "https://" + url;
        Uri uri;
        return Uri.TryCreate(url, UriKind.Absolute, out uri) && uri.Scheme == "https" && uri.Host == "web.whatsapp.com";
    }
    private static bool Instinct(AutomationElement window)
    {
        var doc = window.FindFirst(TreeScope.Descendants, Kind(ControlType.Document));
        if (doc == null || !IsWhatsApp(doc, window)) return false;
        var heading = new AndCondition(Kind(ControlType.Button), Named("연락처 정보 Instinct", "Contact info Instinct"));
        var composer = new AndCondition(Kind(ControlType.Edit), Named("Instinct에 메시지를 입력하세요", "Type a message to Instinct"));
        var contact = doc.FindFirst(TreeScope.Descendants, heading);
        if (contact == null) return false;
        var header = TreeWalker.ControlViewWalker.GetParent(contact);
        if (header == null) return false;
        var main = TreeWalker.ControlViewWalker.GetParent(header);
        if (main == null || main.Current.ControlType != ControlType.Group || main.FindFirst(TreeScope.Descendants, composer) == null) return false;
        var author = main.FindFirst(TreeScope.Descendants, Named("Instinct님:", "Instinct:", "회원님:", "You:"));
        if (author == null) return false;
        var firstRow = author;
        while (firstRow != null && firstRow.Current.ControlType != ControlType.DataItem && !Automation.Compare(firstRow, main))
            firstRow = TreeWalker.ControlViewWalker.GetParent(firstRow);
        if (firstRow == null || firstRow.Current.ControlType != ControlType.DataItem) return false;
        var list = TreeWalker.ControlViewWalker.GetParent(firstRow);
        object textPattern;
        if (list == null || !doc.TryGetCurrentPattern(TextPattern.Pattern, out textPattern)) return false;
        var documentText = (TextPattern)textPattern;
        bool incoming = false;
        string day = "";
        foreach (AutomationElement row in list.FindAll(TreeScope.Children, Condition.TrueCondition))
        {
            if (row.Current.ControlType != ControlType.DataItem)
            {
                var label = documentText.RangeFromChild(row).GetText(64).Replace("\uFFFC","").Trim();
                if (Regex.IsMatch(label, @"^(오늘|어제|Today|Yesterday|\d{4}[.\-/년].{1,16})$")) { day = label; incoming = false; }
                continue;
            }
            var message = documentText.RangeFromChild(row).GetText(-1).Replace("\uFFFC","").Trim();
            var speaker = Regex.Match(message, @"^(Instinct님:|Instinct:|회원님:|You:)\s*");
            if (speaker.Success) { incoming = speaker.Value.StartsWith("Instinct", StringComparison.Ordinal); message = message.Substring(speaker.Length); }
            if (row.FindAll(TreeScope.Descendants, Kind(ControlType.Button)).Cast<AutomationElement>().Any(n => Regex.IsMatch(n.Current.Name ?? "", @"읽음|전달됨|보냄|\b(Read|Delivered|Sent)\b", RegexOptions.IgnoreCase))) incoming = false;
            if (!incoming) continue;
            var time = Regex.Match(message, @"(?:오전|오후)\s*\d{1,2}:\d{2}$|\b\d{1,2}:\d{2}(?:\s?[AP]M)?$", RegexOptions.IgnoreCase);
            if (!time.Success) continue;
            Add(message.Substring(0,time.Index).TrimEnd(), day + " " + time.Value);
        }
        return main.FindFirst(TreeScope.Descendants, heading) != null && main.FindFirst(TreeScope.Descendants, composer) != null && IsWhatsApp(doc, window);
    }
    [MTAThread]
    private static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        bool cue = args.Length == 2 && args[0] == "Cue" && (args[1]=="status" || Regex.IsMatch(args[1], @"^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$"));
        if (!cue && (args.Length != 1 || (args[0] != "Poke" && args[0] != "Instinct"))) return 2;
        bool poke = args[0] == "Poke", matched = false;
        EnumWindows(delegate(IntPtr hwnd, IntPtr unused) {
            try {
                var title = Title(hwnd);
                if (!IsWindowVisible(hwnd) || (cue ? !IsTelegramTitle(title,"Cue") : poke ? !IsTelegramTitle(title,"Poke 🌴") : !Regex.IsMatch(title, @"^(?:\(\d+\)\s*)?WhatsApp(?:\s*[-–].*)?$"))) return true;
                int pid; GetWindowThreadProcessId(hwnd, out pid);
                string app;
                using (var process = Process.GetProcessById(pid)) app = process.ProcessName;
                if ((cue || poke) ? app != "Telegram" : (app != "chrome" && app != "msedge")) return true;
                Rows.Clear();
                var root = AutomationElement.FromHandle(hwnd);
                if (cue) {
                    var profile = new AndCondition(Kind(ControlType.Text), Named("@manus_ai_agent_bot"));
                    matched = root.FindFirst(TreeScope.Descendants, profile) != null
                        && (args[1]=="status" || Telegram(root,"Cue",args[1]))
                        && Title(hwnd)==title && root.FindFirst(TreeScope.Descendants, profile)!=null;
                } else matched = (poke ? Telegram(root,"Poke 🌴",null) : Instinct(root)) && Title(hwnd) == title;
                if (!matched) Rows.Clear();
            } catch (Exception) { Rows.Clear(); matched = false; }
            return !matched;
        }, IntPtr.Zero);
        Console.WriteLine(new JavaScriptSerializer { MaxJsonLength = 4194304 }.Serialize(new { matched, rows = Rows }));
        return 0;
    }
}
