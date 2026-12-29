package company

import (
	"slices"
	"strings"

	"kami/internal/shared"
)

// AreaPrefix makes the id of an area among the accounts that the owner opens to somebody, such
// as area:money.
const AreaPrefix = "area:"

// AreasIn picks the areas from a list of what is opened.
func AreasIn(opened []string) []string {
	var found []string
	for _, id := range opened {
		if name, ok := strings.CutPrefix(id, AreaPrefix); ok {
			found = append(found, name)
		}
	}
	return found
}

// parts say what belongs to an area besides its own collections, for somebody who only has that
// area. Numbers about the money of the business are in money alone.
var parts = map[string]struct {
	sees, asks, changes []string
}{
	"customers": {[]string{"items"}, []string{"party.twins"}, []string{"party.join", "party.split", "party.file"}},
	"invoices": {[]string{"parties", "items"}, []string{"country", "paper.letter", "paper.page", "report"},
		[]string{"paper.answer", "paper.cancel", "paper.discard", "paper.file", "paper.files", "paper.issue", "paper.pay", "paper.receive", "paper.remind", "paper.repeat", "paper.save", "paper.send", "paper.sent", "paper.turn"}},
	"money": {[]string{"papers", "parties"}, []string{"books", "country", "forecast", "movement.suggest", "needs", "paper.page", "period.check", "report"},
		[]string{"ledger.account", "ledger.add", "ledger.export", "ledger.make", "ledger.rate", "ledger.remove", "ledger.start", "movement.add", "movement.answer", "movement.file", "movement.import", "movement.match", "movement.rate", "movement.remove", "movement.sort", "movement.transfer", "movement.unmatch", "paper.file", "paper.files", "paper.pay", "paper.receive", "period.close", "period.folder", "period.open"}},
	"support":   {[]string{"parties", "papers", "items", "touches"}, nil, []string{"case.send"}},
	"marketing": {[]string{"parties"}, nil, nil},
	// The numbers of the map show the money too, so they need both.
	"company": {},
}

// salesReports are in the area invoices. The others say what the business has and earns.
var salesReports = []string{"open", "sales"}

// Readers are those of the areas in which somebody can read a collection.
func Readers(areas []string, collection string) []string {
	return slices.DeleteFunc(slices.Clone(areas), func(id string) bool {
		area, _ := AreaOf(id)
		return !slices.Contains(area.Collections, collection) && !slices.Contains(parts[id].sees, collection)
	})
}

// Writers are those of the areas in which somebody can change records of a collection.
func Writers(areas []string, collection string) []string {
	return slices.DeleteFunc(slices.Clone(areas), func(id string) bool {
		area, _ := AreaOf(id)
		return !slices.Contains(area.Collections, collection)
	})
}

// Runners are those of the areas that a command belongs to. report is the name of a report.
func Runners(areas []string, command shared.Command, report string) []string {
	if command.Name == "map" || command.Name == "map.records" {
		if slices.Contains(areas, "company") && slices.Contains(areas, "money") {
			return []string{"company"}
		}
		return nil
	}
	return slices.DeleteFunc(slices.Clone(areas), func(id string) bool {
		if command.Name == "report" && id == "invoices" && !slices.Contains(salesReports, report) {
			return true
		}
		return !slices.Contains(parts[id].asks, command.Name) && !slices.Contains(parts[id].changes, command.Name)
	})
}

// teamFields are what everybody may know about somebody in the team. The rest, such as notes and
// what an hour costs, is for those who have the area people.
var teamFields = []string{"name", "kind", "roles", "jobTitle", "email", "phone"}

// workOf are the kinds of work in the areas that share the collection.
var workOf = map[string][]string{"people": {"hours", "absence"}, "projects": {"project", "job", "booking"}}

// Seen is a record as somebody with these areas may read it, or nil.
func Seen(areas []string, collection string, value map[string]any) map[string]any {
	switch collection {
	case "parties":
		roles, _ := value["roles"].([]any)
		if !slices.Contains(roles, any("team")) || slices.Contains(areas, "people") {
			return value
		}
		less := map[string]any{}
		for _, field := range teamFields {
			if v, there := value[field]; there {
				less[field] = v
			}
		}
		return less
	case "work":
		kind, _ := value["kind"].(string)
		if !slices.ContainsFunc(areas, func(id string) bool { return slices.Contains(workOf[id], kind) }) {
			return nil
		}
	case "accounts":
		if private, _ := value["private"].(bool); private {
			return nil
		}
	}
	return value
}
