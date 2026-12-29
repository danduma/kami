package shared

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"sync"
	"testing"
	"time"
)

var people = Definition{Collection: "people", Title: "People", Fields: []Field{
	{Name: "name", Kind: "text", Needed: true, Search: true, Sort: true},
	{Name: "email", Kind: "text", Many: true, Search: true},
	{Name: "role", Kind: "choice", Many: true, Choices: []Choice{{ID: "customer"}, {ID: "supplier"}}},
	{Name: "limit", Kind: "amount", Sort: true},
	{Name: "since", Kind: "date"},
}}
var bills = Definition{Collection: "bills", Commands: []string{"number", "issued"}, Locked: "issued", Open: []string{"note"}, Fields: []Field{
	{Name: "number", Kind: "text"}, {Name: "issued", Kind: "date"}, {Name: "total", Kind: "amount", Sort: true}, {Name: "note", Kind: "text"},
	{Name: "state", Kind: "choice", Choices: []Choice{{ID: "draft"}, {ID: "sent"}}},
	{Name: "lines", Kind: "group", Many: true, Fields: []Field{{Name: "text", Kind: "text", Needed: true}, {Name: "price", Kind: "amount"}}},
	{Name: "to", Kind: "link", To: "people"},
}}
var owner = Author{Kind: "owner"}

func made(t *testing.T) *Database {
	t.Helper()
	s := New(t.TempDir())
	t.Cleanup(func() { s.Close() })
	s.Register("shop", Command{Name: "issue", Run: func(ctx context.Context, tx *Tx, input json.RawMessage) (any, error) {
		var in struct{ ID string }
		if err := Decode(input, &in); err != nil {
			return nil, err
		}
		if _, err := tx.Get(ctx, "bills", in.ID); err != nil {
			return nil, err
		}
		issued, err := tx.All(ctx, "bills", map[string]any{"number": map[string]any{"set": true}})
		if err != nil {
			return nil, err
		}
		number := fmt.Sprintf("%03d", len(issued)+1)
		_, err = tx.Put(ctx, "bills", in.ID, map[string]any{"number": number, "issued": "2026-12-30"})
		return map[string]string{"number": number}, err
	}})
	d, err := s.Make(t.Context(), "shop")
	if err != nil {
		t.Fatal(err)
	}
	if err := d.Install(t.Context(), 1, []Definition{people, bills}, nil); err != nil {
		t.Fatal(err)
	}
	return d
}

var changes int

func put(collection, id, value string) Mutation {
	changes++
	return Mutation{ChangeID: fmt.Sprint("c", changes), Operation: "put", Collection: collection, ID: id, Value: json.RawMessage(value)}
}

func save(t *testing.T, d *Database, m Mutation) Record {
	t.Helper()
	r, err := d.Write(t.Context(), owner, []Mutation{m})
	if err != nil {
		t.Fatal(err)
	}
	return r[0].Record
}

func TestARecordIsKeptByItsDefinition(t *testing.T) {
	d := made(t)
	r := save(t, d, put("people", "ann", `{"name":"Ann Berg","role":["customer"],"shoeSize":39,"limit":{"amount":50000,"currency":"EUR"}}`))
	if string(r.Value) != `{"extra":{"shoeSize":39},"limit":{"amount":50000,"currency":"EUR"},"name":"Ann Berg","role":["customer"]}` {
		t.Fatalf("%s", r.Value)
	}
	r = save(t, d, put("people", "ann", `{"limit":null,"since":"2020-02-29"}`))
	if string(r.Value) != `{"extra":{"shoeSize":39},"name":"Ann Berg","role":["customer"],"since":"2020-02-29"}` {
		t.Fatalf("%s", r.Value)
	}
	for value, field := range map[string]string{
		`{"email":["a@example.test"]}`:                          "name",
		`{"name":"B","role":["boss"]}`:                          "role",
		`{"name":"B","limit":{"amount":12.5,"currency":"EUR"}}`: "limit",
		`{"name":"B","limit":1250}`:                             "limit",
		`{"name":"B","since":"30.12.2026"}`:                     "since",
		`{"name":"B","from":{"id":"7"}}`:                        "from",
	} {
		_, err := d.Write(t.Context(), owner, []Mutation{put("people", "ok", `{"name":"Fine"}`), put("people", "", value)})
		var why *Invalid
		if !errors.As(err, &why) || !errors.Is(err, ErrInvalid) || why.Field != field || why.Reason == "" {
			t.Errorf("%s: %v", value, err)
		}
	}
	if _, err := d.Get(t.Context(), "people", "ok"); !errors.Is(err, ErrNotFound) {
		t.Fatal("part of a refused batch was saved")
	}
	if _, err := d.Write(t.Context(), owner, []Mutation{put("cars", "", `{}`)}); err == nil || !strings.Contains(err.Error(), "bills, people") {
		t.Fatal(err)
	}
}

func TestAChangeHappensOnce(t *testing.T) {
	d := made(t)
	m := put("people", "", `{"name":"Ann"}`)
	first := save(t, d, m)
	again, err := d.Write(t.Context(), owner, []Mutation{m})
	if err != nil || !again[0].Replayed || again[0].Record.ID != first.ID {
		t.Fatalf("%+v %v", again, err)
	}
	m.Value = json.RawMessage(`{"name":"Bea"}`)
	if _, err := d.Write(t.Context(), owner, []Mutation{m}); !errors.Is(err, ErrChangeConflict) {
		t.Fatal(err)
	}
	same := save(t, d, put("people", first.ID, `{"name":"Ann"}`))
	if same.Position != first.Position {
		t.Fatal("a change without a difference was kept")
	}
	if _, err := d.Write(t.Context(), owner, []Mutation{{ChangeID: "gone", Operation: "delete", Collection: "people", ID: first.ID}}); err != nil {
		t.Fatal(err)
	}
	if late := save(t, d, put("people", first.ID, `{"name":"Late"}`)); !late.Deleted {
		t.Fatal("a deleted record came back")
	}
}

func TestOnlyACommandChangesWhatWasIssued(t *testing.T) {
	d := made(t)
	save(t, d, put("bills", "a", `{"total":{"amount":100,"currency":"EUR"},"lines":[{"text":"Cards"}]}`))
	if _, err := d.Write(t.Context(), owner, []Mutation{put("bills", "a", `{"number":"7"}`)}); !errors.Is(err, ErrLocked) {
		t.Fatal(err)
	}
	answer, err := d.Run(t.Context(), owner, "once", "issue", json.RawMessage(`{"id":"a"}`))
	if err != nil || string(answer) != `{"number":"001"}` {
		t.Fatalf("%s %v", answer, err)
	}
	if again, err := d.Run(t.Context(), owner, "once", "issue", json.RawMessage(`{"id":"a"}`)); err != nil || string(again) != string(answer) {
		t.Fatalf("%s %v", again, err)
	}
	for _, m := range []Mutation{put("bills", "a", `{"total":{"amount":1,"currency":"EUR"}}`), {ChangeID: "x", Operation: "delete", Collection: "bills", ID: "a"}, put("bills", "a", `{"issued":null}`), put("bills", "a", `{"extra":{"x":1}}`)} {
		if _, err := d.Write(t.Context(), owner, []Mutation{m}); !errors.Is(err, ErrLocked) {
			t.Errorf("%+v: %v", m, err)
		}
	}
	save(t, d, put("bills", "a", `{"note":"Paid in cash"}`))
	if _, err := d.Run(t.Context(), owner, "", "issue", json.RawMessage(`{"id":"a","other":1}`)); err == nil || !strings.Contains(err.Error(), `unknown field "other"`) {
		t.Fatal(err)
	}
	if _, err := d.Run(t.Context(), owner, "", "pay", nil); !errors.Is(err, ErrUnknownCommand) {
		t.Fatal(err)
	}
}

func TestCommandsAtTheSameMomentCountOnWithoutAGap(t *testing.T) {
	d := made(t)
	for i := range 12 {
		save(t, d, put("bills", fmt.Sprint(i), `{}`))
	}
	var all sync.WaitGroup
	for i := range 12 {
		all.Add(1)
		go func() {
			defer all.Done()
			if _, err := d.Run(context.Background(), owner, "", "issue", json.RawMessage(fmt.Sprintf(`{"id":"%d"}`, i))); err != nil {
				t.Error(err)
			}
		}()
	}
	all.Wait()
	found, err := d.Query(t.Context(), "SELECT count(DISTINCT number), min(number), max(number) FROM bills")
	if err != nil || fmt.Sprint(found.Rows[0]) != "[12 001 012]" {
		t.Fatalf("%v %v", found.Rows, err)
	}
}

func TestSearchSortAndPages(t *testing.T) {
	d := made(t)
	for i, name := range []string{"Élodie Marchand", "ann berg", "Bernd Ångström", "山田太郎", "Zoë 100% Print"} {
		save(t, d, put("people", fmt.Sprint(i), fmt.Sprintf(`{"name":%q,"email":["p%d@example.test"],"role":["%s"],"limit":{"amount":%d,"currency":"EUR"}}`, name, i, []string{"customer", "supplier"}[i%2], i*100)))
	}
	names := func(opts ListOptions) string {
		t.Helper()
		page, err := d.List(t.Context(), "people", opts)
		if err != nil {
			t.Fatal(err)
		}
		var ids []string
		for _, r := range page.Records {
			ids = append(ids, r.ID)
		}
		return fmt.Sprint(strings.Join(ids, ""), "/", page.Total)
	}
	for want, opts := range map[string]ListOptions{
		"0/1":     {Search: "elod mar"},
		"2/1":     {Search: "angst"},
		"1/1":     {Search: "p1@example"},
		"3/1":     {Search: "太郎"},
		"4/1":     {Search: "0% pr"},
		"/0":      {Search: `nobody" OR 1`},
		"12/4":    {OrderBy: "name", Limit: 2, Where: map[string]any{"id": map[string]any{"ne": "3"}}},
		"43/5":    {OrderBy: "-limit", Limit: 2},
		"2/5":     {OrderBy: "-limit", Limit: 1, Offset: 2},
		"024/3":   {Where: map[string]any{"role": map[string]any{"has": "customer"}}},
		"34/2":    {Where: map[string]any{"limit": map[string]any{"gte": 300.0}}},
		"13/2":    {Where: map[string]any{"id": map[string]any{"in": []any{"1", "3"}}}},
		"01234/5": {Where: map[string]any{"since": map[string]any{"set": false}}},
	} {
		if got := names(opts); got != want {
			t.Errorf("%+v: %s, want %s", opts, got, want)
		}
	}
	if _, err := d.List(t.Context(), "people", ListOptions{OrderBy: "name') --"}); err == nil {
		t.Fatal("a field with SQL in its name")
	}
	groups, err := d.Sum(t.Context(), "people", "limit", nil, ListOptions{})
	if err != nil || len(groups) != 1 || groups[0].Sum != 1000 || groups[0].Currency != "EUR" || groups[0].Count != 5 {
		t.Fatalf("%+v %v", groups, err)
	}
	rows, err := d.Query(t.Context(), `SELECT name, "limit", limit_currency FROM people WHERE "limit" > 200 ORDER BY name`)
	if err != nil || len(rows.Rows) != 2 || rows.Rows[1][2] != "EUR" {
		t.Fatalf("%+v %v", rows, err)
	}
}

func TestTheOwnersFieldsWorkLikeTheOthersAndSurviveAnUpdate(t *testing.T) {
	d := made(t)
	save(t, d, put("people", "ann", `{"name":"Ann","allergies":"Nuts"}`))
	if _, err := d.Define(t.Context(), Definition{Collection: "people", Fields: []Field{{Name: "allergies", Title: "Allergies", Kind: "text", Search: true, Sort: true}, {Name: "role", Choices: []Choice{{ID: "press", Title: "Press"}}}, {Name: "since", Hidden: true}}}); err != nil {
		t.Fatal(err)
	}
	r := save(t, d, put("people", "bea", `{"name":"Bea","allergies":"Milk","role":["press"]}`))
	if string(r.Value) != `{"allergies":"Milk","name":"Bea","role":["press"]}` {
		t.Fatalf("%s", r.Value)
	}
	if page, err := d.List(t.Context(), "people", ListOptions{Search: "milk", OrderBy: "allergies"}); err != nil || page.Total != 1 {
		t.Fatalf("%+v %v", page, err)
	}
	if _, err := d.Define(t.Context(), Definition{Collection: "people", Fields: []Field{{Name: "allergies", Kind: "number"}}}); err == nil {
		t.Fatal("a field changed its kind")
	}
	if _, err := d.Define(t.Context(), Definition{Collection: "machines", Title: "Machines", Fields: []Field{{Name: "name", Kind: "text", Needed: true}, {Name: "owner", Kind: "link", To: "people"}}}); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"records", "Machines", "a-b", "search_x"} {
		if _, err := d.Define(t.Context(), Definition{Collection: name, Fields: []Field{{Name: "a", Kind: "text"}}}); err == nil {
			t.Errorf("%s is a collection", name)
		}
	}

	next := people
	next.Fields = append(next.Fields, Field{Name: "language", Kind: "text"})
	if err := d.Install(t.Context(), 2, []Definition{next, bills}, func(ctx context.Context, tx *Tx, from int) error {
		all, err := tx.All(ctx, "people", nil)
		for _, r := range all {
			if _, putErr := tx.Put(ctx, "people", r.ID, map[string]any{"language": "de"}); putErr != nil {
				err = putErr
			}
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
	// The same database, opened again.
	path := d.store.root
	if err := d.store.Close(); err != nil {
		t.Fatal(err)
	}
	again := New(path)
	defer again.Close()
	if d, _ = again.Get(t.Context(), "shop"); d == nil {
		t.Fatal("not there")
	}
	seen, _ := d.definition("people")
	own, _ := seen.field("allergies")
	since, _ := seen.field("since")
	if _, there := seen.field("language"); !there || !own.Own || own.Title != "Allergies" || !since.Hidden {
		t.Fatalf("%+v", seen)
	}
	rows, err := d.Query(t.Context(), "SELECT language, allergies FROM people WHERE id='bea'")
	if err != nil || fmt.Sprint(rows.Rows) != "[[de Milk]]" {
		t.Fatalf("%v %v", rows.Rows, err)
	}
	if names, err := again.Names(); err != nil || fmt.Sprint(names) != "[shop]" {
		t.Fatal(names, err)
	}
}

func TestTheHistoryNamesWhoChangedWhat(t *testing.T) {
	d := made(t)
	var heard []Change
	d.store.OnChange(func(c Change) { heard = append(heard, c) })
	save(t, d, put("people", "ann", `{"name":"Ann"}`))
	if _, err := d.Write(t.Context(), Author{Kind: "app", Name: "Customers", App: "7"}, []Mutation{put("people", "ann", `{"name":"Ann Berg"}`)}); err != nil {
		t.Fatal(err)
	}
	past, err := d.History(t.Context(), "people", "ann")
	if err != nil || len(past) != 2 || past[0].Author.Name != "Customers" || past[1].Author.Kind != "owner" || string(past[1].Value) != `{"name":"Ann"}` {
		t.Fatalf("%+v %v", past, err)
	}
	if len(heard) != 2 || heard[1].Name != "shop" || fmt.Sprint(heard[1].Collections) != "[people]" {
		t.Fatalf("%+v", heard)
	}
	// What an outside system wrote long ago is not kept twice.
	if _, err := d.Write(t.Context(), Author{Kind: "plugin", Name: "HubSpot"}, []Mutation{put("people", "bo", `{"name":"Bo"}`), put("people", "bo", `{"name":"Bo Li"}`)}); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-OutsideHistory - time.Hour).UTC().Format(time.RFC3339)
	if _, err := d.db.Exec("UPDATE changes SET updated_at=?", old); err != nil {
		t.Fatal(err)
	}
	d.pruned = time.Time{}
	save(t, d, put("people", "cy", `{"name":"Cy"}`))
	if past, _ := d.History(t.Context(), "people", "bo"); len(past) != 0 {
		t.Fatalf("%+v", past)
	}
	if past, _ := d.History(t.Context(), "people", "ann"); len(past) != 2 {
		t.Fatalf("the owner's history was lost: %+v", past)
	}
}

func TestFilesAreKeptByTheirContent(t *testing.T) {
	d := made(t)
	one, err := d.SaveFile(t.Context(), "../receipt.pdf", "application/pdf", strings.NewReader("paper"))
	if err != nil || one.Name != "receipt.pdf" {
		t.Fatalf("%+v %v", one, err)
	}
	two, err := d.SaveFile(t.Context(), "copy.pdf", "application/pdf", strings.NewReader("paper"))
	if err != nil || two.File != one.File {
		t.Fatalf("%+v %v", two, err)
	}
	content, file, err := d.OpenFile(t.Context(), one.File)
	if err != nil {
		t.Fatal(err)
	}
	defer content.Close()
	if raw, _ := io.ReadAll(content); string(raw) != "paper" || file.Mime != "application/pdf" {
		t.Fatalf("%s %+v", raw, file)
	}
	if _, _, err := d.OpenFile(t.Context(), "../../records.sqlite"); !errors.Is(err, ErrNotFound) {
		t.Fatal(err)
	}
}

func TestManyRecordsAnswerAtOnce(t *testing.T) {
	d := made(t)
	const n = 20000
	err := d.Update(t.Context(), owner, func(tx *Tx) error {
		for i := range n {
			if _, err := tx.Put(t.Context(), "people", fmt.Sprintf("p%05d", i), map[string]any{"name": fmt.Sprintf("Customer %05d Street%d", i, i%50), "limit": map[string]any{"amount": i, "currency": "EUR"}}); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, opts := range []ListOptions{{Search: "street7", Limit: 50}, {Search: "12345"}, {OrderBy: "-limit", Limit: 50}, {OrderBy: "name", Limit: 50, Offset: 10000}, {Search: "reet49", Limit: 50}} {
		start := time.Now()
		page, err := d.List(t.Context(), "people", opts)
		if err != nil || len(page.Records) == 0 {
			t.Fatalf("%+v: %v", opts, err)
		}
		took := time.Since(start)
		t.Logf("%+v: %d of %d in %v", opts, len(page.Records), page.Total, took)
		if took > 2*time.Second {
			t.Errorf("%+v took %v", opts, took)
		}
	}
}
