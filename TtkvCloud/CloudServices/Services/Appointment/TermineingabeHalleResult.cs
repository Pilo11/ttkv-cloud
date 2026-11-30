namespace CloudServices.Services.Appointment;

/// <summary>Answer to one auto-saved Halle of the Termineingabe; the page gets it as JSON.</summary>
public sealed class TermineingabeHalleResult
{
    public bool Ok { get; init; }

    /// <summary>Someone else changed this Halle after the page loaded; Location is theirs, the input was not saved.</summary>
    public bool Conflict { get; init; }

    public string? Error { get; init; }

    /// <summary>The Halle now stored; empty when there is none.</summary>
    public string Location { get; init; } = "";

    public static TermineingabeHalleResult Fail(string error) => new() { Error = error };

    public static TermineingabeHalleResult Current(string location, bool ok = true, bool conflict = false, string? error = null) => new()
    {
        Ok = ok,
        Conflict = conflict,
        Error = error,
        Location = location
    };
}
