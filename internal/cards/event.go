package cards

// Event is an entry of a calendar that waits for the owner to have it added, changed or
// deleted. The Host makes it from the request that it sends once they allow it.
type Event struct {
	Does    string `json:"does"` // add, change or delete
	Account string `json:"account,omitempty"`
	EventFacts
	// Was is the entry as it is before a change.
	Was *EventFacts `json:"was,omitempty"`
	// Told: the guests hear of it from the calendar.
	Told bool `json:"told,omitempty"`
	// More: the request says something that is not here.
	More bool `json:"more,omitempty"`
}

// EventFacts are what an entry says. Start and End are what a clock at the place of Zone shows:
// "2026-12-29T19:00", or "2026-12-29" for whole days, of which End is the last.
type EventFacts struct {
	Title     string   `json:"title"`
	Start     string   `json:"start,omitempty"`
	End       string   `json:"end,omitempty"`
	Zone      string   `json:"zone,omitempty"`
	Place     string   `json:"place,omitempty"`
	Notes     string   `json:"notes,omitempty"`
	Guests    []string `json:"guests,omitempty"`
	Tentative bool     `json:"tentative,omitempty"`
	Repeats   bool     `json:"repeats,omitempty"`
}
