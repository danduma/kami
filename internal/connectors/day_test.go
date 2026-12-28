package connectors

import (
	"encoding/json"
	"net/http/httptest"
	"net/url"
	"slices"
	"testing"
	"time"

	"kami/thirdparty/accounts"
)

func TestTheOwnersDayHasWhatIsOnThen(t *testing.T) {
	f := newFixture(t)
	for _, id := range []string{"work", "personal"} {
		if err := f.store.add(Connection{ID: id, Service: "google", Method: App, Access: ReadOnly, Index: []string{"calendar"}}); err != nil {
			t.Fatal(err)
		}
	}
	at := func(text string) time.Time {
		when, err := time.Parse(time.RFC3339, text)
		if err != nil {
			t.Fatal(err)
		}
		return when
	}
	put := func(connection string, item accounts.Item) {
		if err := f.store.put(connection, "calendar", item, 1); err != nil {
			t.Fatal(err)
		}
	}
	review := accounts.Item{ID: "review", Title: "Review", At: at("2027-05-04T08:00:00Z"), Ends: at("2027-05-04T09:00:00Z")}
	put("work", review)
	put("personal", review) // Invited with both accounts.
	put("work", accounts.Item{ID: "late", Title: "Night shift", At: at("2027-05-03T20:00:00Z"), Ends: at("2027-05-03T23:00:00Z")})
	put("work", accounts.Item{ID: "before", Title: "Yesterday", At: at("2027-05-03T20:00:00Z"), Ends: at("2027-05-03T21:00:00Z")})
	put("work", accounts.Item{ID: "after", Title: "Tomorrow", At: at("2027-05-04T22:00:00Z"), Ends: at("2027-05-04T23:00:00Z")})
	put("personal", accounts.Item{ID: "fair", Title: "Fair", At: at("2027-05-03T00:00:00Z"), Ends: at("2027-05-05T00:00:00Z"), WholeDay: true, Free: true})
	put("personal", accounts.Item{ID: "over", Title: "Over", At: at("2027-05-03T00:00:00Z"), Ends: at("2027-05-04T00:00:00Z"), WholeDay: true})

	get := func(from, to string) (int, []Entry) {
		t.Helper()
		answer := httptest.NewRecorder()
		f.Handler().ServeHTTP(answer, httptest.NewRequest("GET", Path+"/calendar?"+url.Values{"from": {from}, "to": {to}}.Encode(), nil))
		var page struct{ Entries []Entry }
		_ = json.Unmarshal(answer.Body.Bytes(), &page)
		return answer.Code, page.Entries
	}
	// The day in Madrid, which is two hours ahead of UTC then.
	code, entries := get("2027-05-04T00:00:00+02:00", "2027-05-05T00:00:00+02:00")
	want := []Entry{
		{ID: "fair", Title: "Fair", Starts: "2027-05-03", Ends: "2027-05-05", WholeDay: true, Free: true},
		{ID: "late", Title: "Night shift", Starts: "2027-05-03T20:00:00Z", Ends: "2027-05-03T23:00:00Z"},
		{ID: "review", Title: "Review", Starts: "2027-05-04T08:00:00Z", Ends: "2027-05-04T09:00:00Z"},
	}
	if code != 200 || !slices.Equal(entries, want) {
		t.Fatalf("%d %+v", code, entries)
	}
	for _, c := range [][2]string{{"", ""}, {"2027-05-05T00:00:00Z", "2027-05-04T00:00:00Z"}, {"2027-05-04T00:00:00Z", "2027-07-04T00:00:00Z"}} {
		if code, _ := get(c[0], c[1]); code != 400 {
			t.Errorf("%v: %d", c, code)
		}
	}
}
