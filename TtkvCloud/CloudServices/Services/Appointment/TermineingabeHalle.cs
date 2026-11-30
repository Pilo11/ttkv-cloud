namespace CloudServices.Services.Appointment;

/// <summary>
/// The Halle typed in the Termineingabe, stored as the Begegnung's Nr (<see cref="TermineMatch.Location"/>):
/// "-" (or nothing) for none, otherwise a single digit (the myTT CSV insert takes one character).
/// wwwroot/js/termineingabe.js checks the same with the same message, keep both in step.
/// </summary>
public static class TermineingabeHalle
{
    public const string FormatError = "Halle: bitte „-“ oder eine Ziffer eingeben.";

    /// <summary>"" for "-" or an empty text, the digit for "0" … "9"; false for anything else.</summary>
    public static bool TryParse(string? text, out string location)
    {
        var trimmed = (text ?? "").Trim();
        location = "";
        if (trimmed is "" or "-" or "–" or "—")
        {
            return true;
        }

        if (trimmed.Length != 1 || !char.IsAsciiDigit(trimmed[0]))
        {
            return false;
        }

        location = trimmed;
        return true;
    }

    /// <summary>What the input shows: the stored Halle, "-" when there is none.</summary>
    public static string Display(string? location) =>
        string.IsNullOrEmpty(location) ? "-" : location;
}
