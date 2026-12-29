package host

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"path/filepath"
	"slices"
	"strings"

	"kami/harness/agent"
	"kami/internal/approvals"
	"kami/internal/channels"
	"kami/internal/company"
	"kami/internal/connectors"
	"kami/internal/shared"
)

// companyChangeKind is a change of records that somebody in a shared chat asked for and the
// owner has to see first.
const companyChangeKind = "company.change"

// sharedCompanyTool is the tool company in a chat with other people. It reaches only the areas
// that the owner opened there, or that their rules open to the person who asked. Whoever asked
// changes only what the rules let them change.
type sharedCompanyTool struct {
	desk *companyDesk
	// scope has the areas among its connections, with the ids of company.AreaPrefix.
	scope func() (connectors.Scope, error)
	// folder is the directory of the chat. Files outside it are out of reach.
	folder string
}

type sharedCompanyArgs struct {
	Operation  string            `json:"operation"`
	Area       string            `json:"area"`
	Collection string            `json:"collection"`
	ID         string            `json:"id"`
	Search     string            `json:"search"`
	Where      map[string]any    `json:"where"`
	OrderBy    string            `json:"orderBy"`
	Limit      int               `json:"limit"`
	Changes    []shared.Mutation `json:"changes"`
	Command    string            `json:"command"`
	Input      json.RawMessage   `json:"input"`
	Once       string            `json:"once"`
	Reason     string            `json:"reason"`
	Path       string            `json:"path"`
	File       string            `json:"file"`
}

const sharedCompanyText = `The database of the business, limited to the areas that are open in this chat: %s. Share only what the request calls for. What is not open here you cannot see, so say that you cannot help with it here, without hinting at what there may be.
guide: how to work in an area. Read it before you change something there for the first time.
describe: the fields of a collection, and the commands. Without collection: what is open here.
list: records of a collection by id, search, where ({"state":"open","due":{"lt":"2027-01-01"}}) and orderBy ("-due").
history: who changed a record, and what it was before.
write: changes [{"operation":"put","collection":"parties","value":{…}}]. put makes a record or changes the named fields, null takes a field out. Never write totals, numbers or states of papers and bank lines: commands do that.
run: a command that describe lists. Code adds up all money: never calculate an amount yourself, ask report for it. Issuing and sending wait for a button.
keep_file, take_file: a file between the folder of this chat and the database.
Only a person whom your owner's rules allow it can have you change something. Amounts are {"amount": whole cents, "currency": "EUR"}: 12.50 is 1250.`

var sharedCompanyOperations = []string{"guide", "describe", "list", "history", "write", "run", "keep_file", "take_file"}

func (t sharedCompanyTool) Spec() agent.ToolSpec {
	word := map[string]any{"type": "string"}
	open := "none"
	if scope, err := t.scope(); err == nil {
		open = strings.Join(company.AreasIn(scope.Connections), ", ")
	}
	parameters, _ := json.Marshal(map[string]any{"type": "object", "additionalProperties": false, "required": []string{"operation"}, "properties": map[string]any{
		"operation": map[string]any{"type": "string", "enum": sharedCompanyOperations}, "area": word, "collection": word, "id": word, "search": word,
		"where": map[string]any{"type": "object"}, "orderBy": word, "limit": map[string]any{"type": "integer"},
		"changes": map[string]any{"type": "array", "items": map[string]any{"type": "object", "required": []string{"operation", "collection"}, "properties": map[string]any{
			"operation": map[string]any{"type": "string", "enum": []string{"put", "patch", "delete"}}, "collection": word, "id": word, "value": map[string]any{"type": "object"}, "changeId": word}}},
		"command": word, "input": map[string]any{"type": "object"}, "once": word, "reason": map[string]any{"type": "string", "description": "One sentence for whoever decides"},
		"path": word, "file": word,
	}})
	return agent.ToolSpec{Name: "company", Description: fmt.Sprintf(sharedCompanyText, open), Parameters: parameters}
}

func (t sharedCompanyTool) Validate(raw json.RawMessage) error {
	_, err := t.arguments(raw)
	return err
}

func (sharedCompanyTool) arguments(raw json.RawMessage) (sharedCompanyArgs, error) {
	var a sharedCompanyArgs
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&a); err != nil {
		return a, err
	}
	if decoder.Decode(new(any)) != io.EOF {
		return a, errors.New("unexpected text after the arguments")
	}
	needs := map[string][]string{"guide": {a.Area, "area"}, "list": {a.Collection, "collection"}, "run": {a.Command, "command"}, "history": {a.Collection, "collection", a.ID, "id"}, "keep_file": {a.Path, "path"}, "take_file": {a.File, "file", a.Path, "path"}}[a.Operation]
	for i := 0; i+1 < len(needs); i += 2 {
		if needs[i] == "" {
			return a, fmt.Errorf("%s needs %s", a.Operation, needs[i+1])
		}
	}
	if !slices.Contains(sharedCompanyOperations, a.Operation) {
		return a, fmt.Errorf("the operation is one of %s", strings.Join(sharedCompanyOperations, ", "))
	}
	if a.Operation == "write" && len(a.Changes) == 0 {
		return a, errors.New("write needs changes")
	}
	return a, nil
}

var (
	errNotOpen  = errors.New("this is not open here. Say that you cannot help with it in this chat")
	errOnlyRead = errors.New("here you may only look things up for whoever asked. Pass the request on with the channel tool")
)

func (t sharedCompanyTool) Execute(ctx context.Context, raw json.RawMessage) (string, error) {
	a, err := t.arguments(raw)
	if err != nil {
		return "", err
	}
	scope, err := t.scope()
	if err != nil {
		return "", err
	}
	out, err := t.do(ctx, a, scope)
	if err != nil {
		return "", err
	}
	if text, ok := out.(string); ok {
		return text, nil
	}
	data, err := json.Marshal(out)
	return string(data), err
}

func (t sharedCompanyTool) do(ctx context.Context, a sharedCompanyArgs, scope connectors.Scope) (any, error) {
	areas := company.AreasIn(scope.Connections)
	if a.Operation == "guide" {
		if !slices.Contains(areas, a.Area) {
			return nil, errNotOpen
		}
		return guideOf(a.Area)
	}
	database, err := t.desk.Open(ctx)
	if errors.Is(err, shared.ErrNotFound) {
		return nil, errNotOpen
	}
	if err != nil {
		return nil, err
	}
	switch a.Operation {
	case "describe":
		return t.describe(database, areas, a.Collection)
	case "list", "history":
		if len(company.Readers(areas, a.Collection)) == 0 {
			return nil, errNotOpen
		}
		if a.Operation == "list" && a.ID == "" {
			return t.list(ctx, database, areas, a)
		}
		record, err := database.Get(ctx, a.Collection, a.ID)
		if err != nil {
			return nil, err
		}
		value, whole, err := seen(areas, a.Collection, record.Value)
		if err != nil {
			return nil, err
		}
		if value == nil || a.Operation == "history" && !whole {
			return nil, errNotOpen
		}
		if a.Operation == "history" {
			return database.History(ctx, a.Collection, a.ID)
		}
		return map[string]any{"id": record.ID, "value": value}, nil
	case "write":
		return t.write(ctx, database, areas, scope, a)
	case "run":
		return t.run(ctx, database, areas, scope, a)
	case "keep_file":
		if len(may(scope, areas)) == 0 {
			return nil, errOnlyRead
		}
		path, err := t.inside(a.Path)
		if err != nil {
			return nil, err
		}
		return companyTool{desk: t.desk}.keep(ctx, database, path)
	}
	return t.take(ctx, database, areas, a)
}

// may are the areas in which the person who asked can have something changed.
func may(scope connectors.Scope, areas []string) []string {
	return slices.DeleteFunc(slices.Clone(areas), func(id string) bool {
		_, allowed := scope.Changes[company.AreaPrefix+id]
		return !allowed || scope.Origin.Shared == nil
	})
}

// asked is the origin of a request in one of these areas, preferably one in which the person
// decides.
func asked(scope connectors.Scope, areas []string) (origin approvals.Origin, decides bool) {
	area := company.AreaPrefix + areas[0]
	for _, id := range areas {
		if scope.Changes[company.AreaPrefix+id] {
			area, decides = company.AreaPrefix+id, true
			break
		}
	}
	origin = scope.Origin
	origin.Connection = area
	who := *scope.Origin.Shared
	who.Area, who.OwnerDecides = area, !decides
	origin.Shared = &who
	return origin, decides
}

func (t sharedCompanyTool) author(scope connectors.Scope) shared.Author {
	return shared.Author{Kind: "kami", Name: scope.Origin.Shared.Person, Chat: scope.Origin.Chat}
}

// seen is a record as these areas show it. whole says that nothing was left out.
func seen(areas []string, collection string, raw json.RawMessage) (map[string]any, bool, error) {
	var value map[string]any
	if err := json.Unmarshal(raw, &value); err != nil {
		return nil, false, err
	}
	less := company.Seen(areas, collection, value)
	return less, len(less) == len(value), nil
}

func (t sharedCompanyTool) list(ctx context.Context, database *shared.Database, areas []string, a sharedCompanyArgs) (any, error) {
	limit := min(a.Limit, 100)
	if limit <= 0 {
		limit = 30
	}
	page, err := database.List(ctx, a.Collection, shared.ListOptions{Where: a.Where, Search: a.Search, OrderBy: a.OrderBy, Limit: limit})
	if err != nil {
		return nil, err
	}
	type row struct {
		ID    string         `json:"id"`
		Value map[string]any `json:"value"`
	}
	rows, hidden := []row{}, 0
	for _, r := range page.Records {
		value, whole, err := seen(areas, a.Collection, r.Value)
		if err != nil {
			return nil, err
		}
		// Finding somebody by a field that is not shown would tell what is in it.
		if value == nil || !whole && (a.Search != "" || len(a.Where) > 0 || a.OrderBy != "") {
			hidden++
			continue
		}
		rows = append(rows, row{r.ID, value})
	}
	out := map[string]any{"records": rows}
	if hidden == 0 {
		out["total"] = page.Total
	}
	return out, nil
}

func (t sharedCompanyTool) describe(database *shared.Database, areas []string, collection string) (any, error) {
	all := slices.DeleteFunc(database.Definitions(), func(d shared.Definition) bool { return len(company.Readers(areas, d.Collection)) == 0 })
	if collection != "" {
		at := slices.IndexFunc(all, func(d shared.Definition) bool { return d.Collection == collection })
		if at < 0 {
			return nil, errNotOpen
		}
		return all[at], nil
	}
	short := []map[string]any{}
	for _, d := range all {
		var fields []string
		for _, f := range d.Fields {
			if !f.Hidden {
				fields = append(fields, f.Name)
			}
		}
		short = append(short, map[string]any{"collection": d.Collection, "about": d.About, "fields": strings.Join(fields, " ")})
	}
	commands := slices.DeleteFunc(database.Commands(), func(c shared.Command) bool { return len(company.Runners(areas, c, "open")) == 0 })
	return map[string]any{"areas": areas, "collections": short, "commands": commands}, nil
}

func (t sharedCompanyTool) write(ctx context.Context, database *shared.Database, areas []string, scope connectors.Scope, a sharedCompanyArgs) (any, error) {
	open, titles, deletions := may(scope, areas), []string{}, 0
	for _, change := range a.Changes {
		if len(company.Readers(areas, change.Collection)) == 0 {
			return nil, errNotOpen
		}
		writers := company.Writers(open, change.Collection)
		if len(writers) == 0 {
			return nil, errOnlyRead
		}
		if change.ID != "" { // What is not shown here is not changed here either.
			if old, err := database.Get(ctx, change.Collection, change.ID); err == nil {
				if _, whole, err := seen(areas, change.Collection, old.Value); err != nil || !whole {
					return nil, errors.Join(err, errNotOpen)
				}
			} else if !errors.Is(err, shared.ErrNotFound) {
				return nil, err
			}
		}
		if change.Operation == "delete" {
			deletions++
		}
		open = writers // One card is for one area, whoever decides there.
		titles = append(titles, change.Operation+" "+change.Collection+" "+change.ID+" "+string(change.Value))
	}
	origin, decides := asked(scope, open)
	if scope.HoldAll || deletions > manyDeletions {
		origin.Shared.OwnerDecides = scope.HoldAll || !decides
		return t.desk.ask(companyChangeKind, origin, fmt.Sprintf("Change %d records of the business%s?", len(a.Changes), origin.For()), a.Reason, strings.Join(titles, "\n"), heldChanges{database.Name, withIDs(a.Changes), t.author(scope)})
	}
	return t.desk.write(ctx, database, origin, t.author(scope), a.Changes)
}

func (t sharedCompanyTool) run(ctx context.Context, database *shared.Database, areas []string, scope connectors.Scope, a sharedCompanyArgs) (any, error) {
	at := slices.IndexFunc(database.Commands(), func(c shared.Command) bool { return c.Name == a.Command })
	if at < 0 {
		return nil, errNotOpen
	}
	command := database.Commands()[at]
	var report struct{ Name string }
	if command.Name == "report" && json.Unmarshal(a.Input, &report) != nil {
		return nil, errors.New("report needs a name")
	}
	if len(company.Runners(areas, command, report.Name)) == 0 {
		return nil, errNotOpen
	}
	if command.Reads {
		return database.Run(ctx, shared.Author{Kind: "kami"}, a.Once, a.Command, a.Input)
	}
	open := company.Runners(may(scope, areas), command, report.Name)
	if len(open) == 0 {
		return nil, errOnlyRead
	}
	origin, _ := asked(scope, open)
	title, detail, err := database.Ask(ctx, a.Command, a.Input)
	if err != nil {
		return nil, err
	}
	if title == "" && scope.HoldAll && command.Work == nil {
		title, detail = "Run "+a.Command+"?", string(a.Input)
	}
	if title != "" {
		return t.desk.ask(companyRunKind, origin, strings.TrimSuffix(title, "?")+origin.For()+"?", a.Reason, detail, heldRun{database.Name, a.Command, a.Input, t.author(scope)})
	}
	scope.Origin = origin
	return database.Run(context.WithValue(ctx, scopeKey{}, scope), t.author(scope), a.Once, a.Command, a.Input)
}

// inside gives the real path of a file in the folder of the chat.
func (t sharedCompanyTool) inside(path string) (string, error) {
	outside := errors.New("only files in the folder of this chat can be used here")
	if t.folder == "" {
		return "", outside
	}
	if !filepath.IsAbs(path) {
		path = filepath.Join(t.folder, path)
	}
	base, err := filepath.EvalSymlinks(t.folder)
	if err != nil {
		return "", err
	}
	folder, err := filepath.EvalSymlinks(filepath.Dir(path))
	if err != nil {
		return "", outside
	}
	real := filepath.Join(folder, filepath.Base(path))
	if found, err := filepath.EvalSymlinks(real); err == nil {
		real = found
	}
	if within, err := filepath.Rel(base, real); err != nil || !filepath.IsLocal(within) {
		return "", outside
	}
	return real, nil
}

// take gives a file only when a record that is open here has it.
func (t sharedCompanyTool) take(ctx context.Context, database *shared.Database, areas []string, a sharedCompanyArgs) (any, error) {
	path, err := t.inside(a.Path)
	if err != nil {
		return nil, err
	}
	rows, err := database.Query(ctx, "SELECT collection, value FROM records WHERE deleted=0 AND instr(value, ?)>0 LIMIT 50", `"`+a.File+`"`)
	if err != nil {
		return nil, err
	}
	for _, row := range rows.Rows {
		collection := fmt.Sprint(row[0])
		if len(company.Readers(areas, collection)) == 0 {
			continue
		}
		if value, whole, err := seen(areas, collection, json.RawMessage(fmt.Sprint(row[1]))); err == nil && value != nil && whole {
			return companyTool{desk: t.desk}.take(ctx, database, a.File, path)
		}
	}
	return nil, errNotOpen
}

// guideOf is the part of the skill about an area. The chats with other people have no skills.
func guideOf(area string) (string, error) {
	name := map[string]string{"company": "map", "projects": "people"}[area]
	if name == "" {
		name = area
	}
	data, err := workSkills.ReadFile("skills/" + businessSkill + "/references/" + name + ".md")
	if errors.Is(err, fs.ErrNotExist) {
		return "There is nothing special about this area. Use describe.", nil
	}
	return string(data), err
}

// toolsFor is what a chat with other people gets: nothing unless an area is open there.
func (d *companyDesk) toolsFor(scope connectors.Scope, now func() (connectors.Scope, error), workspace string) []agent.Tool {
	if len(company.AreasIn(scope.Connections)) == 0 || !d.Exists() {
		return nil
	}
	return []agent.Tool{sharedCompanyTool{desk: d, scope: now, folder: workspace}}
}

// openable lists what the owner can open to people: the connected accounts, and the areas of the
// business that are set up.
func (d *companyDesk) openable(accounts func() ([]channels.Account, error)) func() ([]channels.Account, error) {
	return func() ([]channels.Account, error) {
		list, err := accounts()
		if err != nil || !d.Exists() {
			return list, err
		}
		database, err := d.Open(context.Background())
		if err != nil {
			return list, err
		}
		homes, err := company.Homes(context.Background(), database)
		if err != nil {
			return list, err
		}
		var business struct{ Name string }
		if r, err := database.Get(context.Background(), "business", "main"); err == nil {
			_ = r.Read(&business)
		}
		for _, area := range company.Areas {
			if home, on := homes[area.ID]; on {
				list = append(list, channels.Account{ID: company.AreaPrefix + area.ID, Name: cmp.Or(home.Name, area.Title), Account: cmp.Or(business.Name, "Kami")})
			}
		}
		return list, nil
	}
}
