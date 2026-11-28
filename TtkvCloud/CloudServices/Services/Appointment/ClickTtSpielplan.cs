using System.Text.Json;

namespace CloudServices.Services.Appointment;

/// <summary>
/// What "Spielplan übernehmen" on the myTT page reads from click-TT's Begegnungen page of a Staffel
/// (all pages) and posts as JSON to the new Spielplan: a suggested name, click-TT's date range for
/// the Termine and the Begegnungen (Heim, Gast, Spiellokal-Nr).
/// </summary>
public sealed class ClickTtSpielplan
{
    private const int MaxMatches = 1000;

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public string? Name { get; set; }

    /// <summary>First day click-TT accepts for a Termin (ISO), if the page states it.</summary>
    public string? From { get; set; }

    /// <summary>Last day click-TT accepts for a Termin (ISO), if the page states it.</summary>
    public string? To { get; set; }

    public List<ClickTtBegegnung>? Matches { get; set; }

    public static TermineResult TryParse(string? json, out ClickTtSpielplan plan, out List<BegegnungenCsvRow> rows)
    {
        plan = new ClickTtSpielplan();
        rows = [];
        if (string.IsNullOrWhiteSpace(json))
        {
            return TermineResult.Fail("Es wurden keine Begegnungen aus click-TT übermittelt.");
        }

        try
        {
            plan = JsonSerializer.Deserialize<ClickTtSpielplan>(json, JsonOptions) ?? new ClickTtSpielplan();
        }
        catch (JsonException)
        {
            return TermineResult.Fail("Die Begegnungen aus click-TT konnten nicht gelesen werden.");
        }

        var matches = plan.Matches ?? [];
        if (matches.Count > MaxMatches)
        {
            return TermineResult.Fail($"Zu viele Begegnungen ({matches.Count}). Ein Spielplan umfasst höchstens {MaxMatches}.");
        }

        return BegegnungenCsv.TryCreate(
            matches.Select(match => new BegegnungenCsvRow
            {
                Home = match.Home ?? "",
                Guest = match.Guest ?? "",
                Location = match.Nr ?? ""
            }),
            "Auf der click-TT-Seite wurden keine Begegnungen gefunden.",
            out rows);
    }
}

public sealed class ClickTtBegegnung
{
    public string? Home { get; set; }
    public string? Guest { get; set; }

    /// <summary>Spiellokal number in click-TT; stored as the Begegnung's Nr (Location).</summary>
    public string? Nr { get; set; }
}
