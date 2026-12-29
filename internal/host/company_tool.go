package host

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/google/uuid"
	"kami/harness/agent"
	"kami/internal/approvals"
	"kami/internal/company"
	"kami/internal/connectors"
	"kami/internal/shared"
)

// manyDeletions in one go wait for the owner, as in an App.
const manyDeletions = 20

// companyTool is how agents work with the company and other shared databases.
type companyTool struct {
	desk  *companyDesk
	scope func(context.Context) connectors.Scope
	// author of the changes, without the chat.
	author string
	// folder that files are taken from and put into, or "" for any that the agent reaches.
	folder string
}

type companyArgs struct {
	Operation  string             `json:"operation"`
	Database   string             `json:"database"`
	Collection string             `json:"collection"`
	ID         string             `json:"id"`
	Search     string             `json:"search"`
	Where      map[string]any     `json:"where"`
	OrderBy    string             `json:"orderBy"`
	Limit      int                `json:"limit"`
	Query      string             `json:"query"`
	Args       []any              `json:"args"`
	Changes    []shared.Mutation  `json:"changes"`
	Command    string             `json:"command"`
	Input      json.RawMessage    `json:"input"`
	Once       string             `json:"once"`
	Define     *shared.Definition `json:"define"`
	Business   map[string]any     `json:"business"`
	Areas      []setupArea        `json:"areas"`
	Tasks      *bool              `json:"tasks"`
	Reason     string             `json:"reason"`
	Path       string             `json:"path"`
	File       string             `json:"file"`
}

const companyToolText = `The user's business: one database for customers, products, deals, quotes, invoices, bills, bank lines, complaints, campaigns and the map of the company. The ready Apps (Customers, Invoices, Money, Support, Marketing, Company) and all of you use the same records. Load the skill running-a-business before you set something up or work in an area for the first time.
overview: what is set up, where each area lives, how many records there are, what needs attention. Begin here.
describe: the fields of a collection, and the commands. Without collection: all collections in one line each.
list: records of a collection by search, where ({"state":"open","due":{"lt":"2027-01-01"}}; also ne, gte, gt, lte, in, has, set) and orderBy ("-due").
query: one read-only SQL statement. Each collection is a view with its fields as columns; an amount is in cents in the column of its name, with its currency in NAME_currency.
write: changes [{"operation":"put","collection":"parties","value":{…}}]. put makes a record or changes the named fields, patch needs an id, null takes a field out. Never write totals, numbers or states of papers and bank lines: commands do that. Look for an existing customer before you add one.
run: a command, such as paper.save, paper.issue, movement.file, report, forecast or map. describe lists them with an example of the input. Code adds up all money: never calculate an amount yourself, ask report or query for it. Some wait for the user's button.
define: adds the user's own fields or a collection: {"collection":"items","fields":[{"name":"paperWeight","title":"Paper weight","kind":"number"}]}. Look first whether a field for it exists. The Apps show new fields by themselves.
setup: sets areas up: business (name, country, currency, …) and areas [{"id":"customers","how":"I found 38 in your mail"}]. home is kami, or outside with connection and connectionName when a connected account has the records already: those of accountsWithRecords in the overview are copied by themselves, and area.compare shows both sides first. One area is set up at once. Several make one card for the user, with how as the line beside each. tasks says whether the scheduled tasks of the areas are made too; they are when a card asks.
history: who changed a record, and what it was before.
keep_file: puts the file at path into the database and returns what a file field needs. movement.file reads a kept bank statement, paper.file a bill, party.file contacts. take_file: writes the kept file to path, for sending or reading it.
Amounts are {"amount": whole cents, "currency": "EUR"}: 12.50 is 1250. Dates are 2027-01-31.`

var companyOperations = []string{"overview", "describe", "list", "query", "write", "run", "define", "setup", "history", "keep_file", "take_file"}

func (t companyTool) Spec() agent.ToolSpec {
	word := func(text string) map[string]any { return map[string]any{"type": "string", "description": text} }
	object := func(text string) map[string]any { return map[string]any{"type": "object", "description": text} }
	parameters, _ := json.Marshal(map[string]any{"type": "object", "additionalProperties": false, "required": []string{"operation"}, "properties": map[string]any{
		"operation":  map[string]any{"type": "string", "enum": companyOperations},
		"database":   word("Only for another shared database than the company"),
		"collection": word("describe, list, history"),
		"id":         word("list, history: one record"),
		"search":     word("list: words"),
		"where":      object("list: conditions by field"),
		"orderBy":    word("list: a field, with - for the highest or latest first"),
		"limit":      map[string]any{"type": "integer", "description": "list: at most 200, 30 without it"},
		"query":      word("query: SELECT …"),
		"args":       map[string]any{"type": "array", "description": "query: bound parameters"},
		"changes": map[string]any{"type": "array", "items": map[string]any{"type": "object", "required": []string{"operation", "collection"}, "properties": map[string]any{
			"operation": map[string]any{"type": "string", "enum": []string{"put", "patch", "delete"}}, "collection": word(""), "id": word(""), "value": object(""), "changeId": word("Only to repeat a change safely")}}},
		"command":  word("run"),
		"input":    object("run"),
		"once":     word("run: a name that makes a repeated call harmless"),
		"define":   object("define: collection, title, about, fields [{name,title,kind,choices,to,many,search,sort,hidden,place}]"),
		"business": object("setup: fields of the collection business"),
		"areas": map[string]any{"type": "array", "items": map[string]any{"type": "object", "additionalProperties": false, "required": []string{"id"}, "properties": map[string]any{
			"id": word(""), "name": word("Its name in the user's language"), "home": map[string]any{"type": "string", "enum": []string{"kami", "outside"}}, "connection": word(""), "connectionName": word(""), "link": word(""), "how": word("One line for the user")}}},
		"tasks":  map[string]any{"type": "boolean"},
		"reason": word("setup, run: one sentence for the card"),
		"path":   word("keep_file, take_file: an absolute path"),
		"file":   word("take_file: the number of the file"),
	}})
	return agent.ToolSpec{Name: "company", Description: companyToolText, Parameters: parameters}
}

func (t companyTool) arguments(raw json.RawMessage) (companyArgs, error) {
	var a companyArgs
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&a); err != nil {
		return a, err
	}
	if decoder.Decode(new(any)) != io.EOF {
		return a, errors.New("unexpected text after the arguments")
	}
	needs := map[string][2]string{"list": {a.Collection, "collection"}, "query": {a.Query, "query"}, "run": {a.Command, "command"}, "history": {a.Collection, "collection"}, "keep_file": {a.Path, "path"}, "take_file": {a.File, "file"}}
	if need, there := needs[a.Operation]; there && need[0] == "" {
		return a, fmt.Errorf("%s needs %s", a.Operation, need[1])
	}
	switch {
	case !slices.Contains(companyOperations, a.Operation):
		return a, fmt.Errorf("the operation is one of %s", strings.Join(companyOperations, ", "))
	case a.Operation == "write" && len(a.Changes) == 0:
		return a, errors.New("write needs changes")
	case a.Operation == "define" && a.Define == nil:
		return a, errors.New("define needs define")
	case a.Operation == "history" && a.ID == "":
		return a, errors.New("history needs id")
	case a.Operation == "take_file" && a.Path == "":
		return a, errors.New("take_file needs path")
	case a.Operation == "setup":
		return a, setupPlan{Business: a.Business, Areas: a.Areas}.check()
	}
	return a, nil
}

func (t companyTool) Validate(raw json.RawMessage) error { _, err := t.arguments(raw); return err }

// readsOnly tells the operations that change nothing.
func (a companyArgs) readsOnly() bool {
	return slices.Contains([]string{"overview", "describe", "list", "query", "history", "take_file"}, a.Operation)
}

func (t companyTool) Execute(ctx context.Context, raw json.RawMessage) (string, error) {
	a, err := t.arguments(raw)
	if err != nil {
		return "", err
	}
	out, err := t.do(ctx, a)
	if err != nil {
		return "", err
	}
	data, err := json.Marshal(out)
	return string(data), err
}

func (t companyTool) do(ctx context.Context, a companyArgs) (any, error) {
	scope := t.scope(ctx)
	author := shared.Author{Kind: "kami", Name: t.author, Chat: scope.Origin.Chat}
	d := t.desk
	if scope.ReadOnly && !a.readsOnly() && a.Operation != "run" {
		return nil, errors.New("here you may only look things up")
	}
	switch a.Operation {
	case "overview":
		return d.overview(ctx, a.Database)
	case "setup":
		return d.propose(ctx, scope.Origin, author, a)
	}
	database, err := d.database(ctx, a.Database, a.Operation == "write" || a.Operation == "define" || a.Operation == "keep_file")
	if err != nil {
		return nil, err
	}
	switch a.Operation {
	case "describe":
		return describe(database, a.Collection)
	case "list":
		if a.ID != "" {
			return database.Get(ctx, a.Collection, a.ID)
		}
		limit := min(a.Limit, 200)
		if limit <= 0 {
			limit = 30
		}
		page, err := database.List(ctx, a.Collection, shared.ListOptions{Where: a.Where, Search: a.Search, OrderBy: a.OrderBy, Limit: limit})
		if err != nil {
			return nil, err
		}
		return listRecords(page), nil
	case "query":
		return database.Query(ctx, a.Query, a.Args...)
	case "history":
		return database.History(ctx, a.Collection, a.ID)
	case "define":
		return database.Define(ctx, *a.Define)
	case "write":
		return d.write(ctx, database, scope.Origin, author, a.Changes)
	case "run":
		return d.run(ctx, database, scope, author, a)
	case "keep_file":
		return t.keep(ctx, database, a.Path)
	}
	return t.take(ctx, database, a.File, a.Path)
}

type listedRecord struct {
	ID    string          `json:"id"`
	Value json.RawMessage `json:"value"`
}

func listRecords(page shared.Page) any {
	records := []listedRecord{}
	for _, r := range page.Records {
		records = append(records, listedRecord{r.ID, r.Value})
	}
	return map[string]any{"total": page.Total, "records": records}
}

func describe(database *shared.Database, collection string) (any, error) {
	all := database.Definitions()
	commands := database.Commands()
	if collection == "" {
		short := []map[string]any{}
		for _, definition := range all {
			var fields []string
			for _, f := range definition.Fields {
				if !f.Hidden {
					fields = append(fields, f.Name)
				}
			}
			short = append(short, map[string]any{"collection": definition.Collection, "about": definition.About, "fields": strings.Join(fields, " ")})
		}
		return map[string]any{"collections": short, "commands": commands}, nil
	}
	at := slices.IndexFunc(all, func(definition shared.Definition) bool { return definition.Collection == collection })
	if at < 0 {
		return nil, fmt.Errorf("there is no collection %q. describe without collection lists them", collection)
	}
	return all[at], nil
}

func (d *companyDesk) write(ctx context.Context, database *shared.Database, origin approvals.Origin, author shared.Author, changes []shared.Mutation) (any, error) {
	deletions := 0
	changes = withIDs(changes)
	for i := range changes {
		if changes[i].Operation == "delete" {
			deletions++
		}
	}
	if deletions > manyDeletions {
		return d.ask(companyDeleteKind, origin, fmt.Sprintf("Delete %d records of the business?", deletions), "", deletedNames(ctx, database, changes), heldChanges{database.Name, changes, author})
	}
	results, err := database.Write(ctx, author, changes)
	if err != nil {
		return nil, err
	}
	saved := []listedRecord{}
	for _, result := range results {
		saved = append(saved, listedRecord{result.Record.ID, result.Record.Value})
	}
	return map[string]any{"saved": saved}, nil
}

// withIDs makes changes that can be repeated.
func withIDs(changes []shared.Mutation) []shared.Mutation {
	for i := range changes {
		if changes[i].ChangeID == "" {
			changes[i].ChangeID = uuid.NewString()
		}
	}
	return changes
}

// deletedNames says what would go, for the card.
func deletedNames(ctx context.Context, database *shared.Database, changes []shared.Mutation) string {
	var lines []string
	for _, change := range changes {
		if change.Operation != "delete" {
			continue
		}
		if len(lines) == 40 {
			lines = append(lines, "…")
			break
		}
		name := change.ID
		if r, err := database.Get(ctx, change.Collection, change.ID); err == nil {
			var fields map[string]any
			_ = json.Unmarshal(r.Value, &fields)
			for _, key := range []string{"name", "title", "number", "text"} {
				if text, ok := fields[key].(string); ok && text != "" {
					name = text
					break
				}
			}
		}
		lines = append(lines, change.Collection+": "+name)
	}
	return strings.Join(lines, "\n")
}

func (d *companyDesk) run(ctx context.Context, database *shared.Database, scope connectors.Scope, author shared.Author, a companyArgs) (any, error) {
	at := slices.IndexFunc(database.Commands(), func(c shared.Command) bool { return c.Name == a.Command })
	if at < 0 {
		var names []string
		for _, c := range database.Commands() {
			names = append(names, c.Name)
		}
		return nil, fmt.Errorf("there is no command %q. There are %s", a.Command, strings.Join(names, ", "))
	}
	if scope.ReadOnly && !database.Commands()[at].Reads {
		return nil, errors.New("here you may only look things up")
	}
	title, detail, err := database.Ask(ctx, a.Command, a.Input)
	if err != nil {
		return nil, err
	}
	if title != "" {
		return d.ask(companyRunKind, scope.Origin, title, a.Reason, detail, heldRun{database.Name, a.Command, a.Input, author})
	}
	output, err := database.Run(context.WithValue(ctx, scopeKey{}, scope), author, a.Once, a.Command, a.Input)
	return output, err
}

func (d *companyDesk) ask(kind string, origin approvals.Origin, title, reason, detail string, kept any) (any, error) {
	payload, err := json.Marshal(kept)
	if err != nil {
		return nil, err
	}
	created, err := d.requests.Create(approvals.Draft{Kind: kind, Origin: origin, Card: approvals.Card{Title: title, Reason: reason, Detail: detail, Payload: payload}})
	if err != nil {
		return nil, err
	}
	return map[string]any{"pending": true, "text": created.WaitText()}, nil
}

// propose sets one area up at once, and asks with one card about several.
func (d *companyDesk) propose(ctx context.Context, origin approvals.Origin, author shared.Author, a companyArgs) (any, error) {
	plan := setupPlan{Business: a.Business, Areas: a.Areas, Author: author, Chat: origin.Chat, Tasks: len(a.Areas) > 1}
	if a.Tasks != nil {
		plan.Tasks = *a.Tasks
	}
	if len(plan.Areas) > 1 {
		name, _ := plan.Business["name"].(string)
		title := "Set up the business?"
		if name != "" {
			title = fmt.Sprintf("Set up %s like this?", name)
		}
		return d.ask(companySetupKind, origin, title, a.Reason, plan.lines(), plan)
	}
	done, err := d.carryOut(ctx, plan)
	if err != nil {
		return nil, err
	}
	out := map[string]any{"done": done}
	if starters := plan.starters(); !plan.Tasks && len(starters) > 0 {
		out["suggestedTasks"] = starters[0].Tasks
		out["next"] = "Offer the suggested tasks in one sentence. Make those the user wants by calling setup again with tasks true, or with scheduled_tasks."
	}
	return out, nil
}

func (d *companyDesk) overview(ctx context.Context, name string) (any, error) {
	areas := []map[string]any{}
	if name == "" || name == company.Name {
		if !d.Exists() {
			for _, area := range company.Areas {
				areas = append(areas, map[string]any{"id": area.ID, "title": area.Title, "does": area.Does, "state": "not set up"})
			}
			return map[string]any{"exists": false, "areas": areas, "next": "Load the skill running-a-business, then use setup."}, nil
		}
	}
	database, err := d.database(ctx, name, false)
	if err != nil {
		return nil, err
	}
	counts := map[string]any{}
	rows, err := database.Query(ctx, "SELECT collection, count(*) FROM records WHERE deleted=0 GROUP BY collection")
	if err != nil {
		return nil, err
	}
	for _, row := range rows.Rows {
		counts[fmt.Sprint(row[0])] = row[1]
	}
	if database.Name != company.Name {
		return map[string]any{"exists": true, "records": counts}, nil
	}
	homes, err := company.Homes(ctx, database)
	if err != nil {
		return nil, err
	}
	programs, err := d.programs()
	if err != nil {
		return nil, err
	}
	for _, area := range company.Areas {
		view := map[string]any{"id": area.ID, "title": area.Title, "does": area.Does, "state": "not set up"}
		if home, on := homes[area.ID]; on {
			view["state"], view["home"] = "on", home
			if home.Home == "outside" && !slices.ContainsFunc(programs, func(p aProgram) bool { return p.ID == home.Connection }) {
				view["note"] = "This account gives Kami no records, or is not connected any more. What Kami has of it stays as it was."
			}
			if id, err := d.apps.ShippedID(ctx, area.App); area.App != "" && err == nil && id != "" {
				view["app"] = id
			}
		}
		areas = append(areas, view)
	}
	var business any
	if r, err := database.Get(ctx, "business", "main"); err == nil {
		business = r.Value
	}
	return map[string]any{"exists": true, "business": business, "areas": areas, "records": counts, "accountsWithRecords": programs, "today": d.Today()}, nil
}

// reach gives the real path of a file, inside the folder of the agent if it has one.
func (t companyTool) reach(path string) (string, error) {
	if !filepath.IsAbs(path) {
		if t.folder == "" {
			return "", errors.New("give an absolute path")
		}
		path = filepath.Join(t.folder, path)
	}
	return filepath.Clean(path), nil
}

func (t companyTool) keep(ctx context.Context, database *shared.Database, path string) (any, error) {
	path, err := t.reach(path)
	if err != nil {
		return nil, err
	}
	content, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer content.Close()
	if info, err := content.Stat(); err != nil || !info.Mode().IsRegular() {
		return nil, errors.New("this is not a file")
	}
	kind := mime.TypeByExtension(strings.ToLower(filepath.Ext(path)))
	if kind == "" {
		kind = "application/octet-stream"
	}
	kind, _, _ = strings.Cut(kind, ";")
	return database.SaveFile(ctx, filepath.Base(path), kind, content)
}

func (t companyTool) take(ctx context.Context, database *shared.Database, file, path string) (any, error) {
	path, err := t.reach(path)
	if err != nil {
		return nil, err
	}
	raw, kept, err := database.ReadFile(ctx, file)
	if err != nil {
		return nil, err
	}
	out, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return nil, err
	}
	_, err = out.Write(raw)
	if err = errors.Join(err, out.Close()); err != nil {
		return nil, err
	}
	return map[string]any{"path": path, "name": kept.Name, "mime": kept.Mime}, nil
}
