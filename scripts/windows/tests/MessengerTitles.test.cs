using System;
internal static class MessengerTitlesTest {
    public static int Main() {
        string[] accepted = { "Poke 🌴", "‎Poke 🌴", "(1) ‎Poke 🌴 – (2)", "‎Poke 🌴 – (7)" };
        string[] rejected = { "Poke", "Other Poke 🌴", "Poke 🌴 group", "Cue", "(1) Another – (2)" };
        foreach (var title in accepted) if (!ReadMessengerReplies.IsTelegramTitle(title,"Poke 🌴")) throw new Exception("Rejected expected chat: " + title);
        foreach (var title in rejected) if (ReadMessengerReplies.IsTelegramTitle(title,"Poke 🌴")) throw new Exception("Accepted wrong chat: " + title);
        Console.WriteLine("Telegram exact chat title checks passed (9 cases)"); return 0;
    }
}
