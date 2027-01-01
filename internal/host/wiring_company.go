package host

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"kami/harness/agent"

	"kami/harness/clock"
	"kami/internal/approvals"
	"kami/internal/apps"
	"kami/internal/company"
	"kami/internal/connectors"
	"kami/internal/hostruntime"
	"kami/internal/scheduled"
	"kami/internal/shared"
	"kami/internal/topics"
)

// readyApps has the Apps of a business, which the image builds from extensions/apps.
const readyApps = "/kami/apps/ready"

// The cards of the company. None of them pays or sends anything.
const (
	companySetupKind  = "company.setup"
	companyRunKind    = "company.run"
	companyDeleteKind = "company.delete"
)

// companyDesk is the company of this account and what belongs to it: its database, its Apps,
// its topics with their scheduled tasks, and the cards.
type companyDesk struct {
	*company.Service
	apps     *apps.Store
	ready    fs.FS
	requests *approvals.Service
	planned  *scheduled.Tasks
	topics   *topics.Service
	accounts *connectors.Service
	mainChat func() string
	publish  func(name string, data any)
	looking  chan func() // Asks for a look at the records of the connected accounts.
}

// scopeKey keeps in the context of a command what the session that runs it may do.
type scopeKey struct{}

// send puts a mail to a customer before the owner: in the chat that asked, or in the main chat
// when an App did.
func (d *companyDesk) send(ctx context.Context, database *shared.Database, author shared.Author, l company.Letter) (string, error) {
	scope, asked := ctx.Value(scopeKey{}).(connectors.Scope)
	if !asked {
		scope = connectors.Scope{All: true, Unattended: true, Origin: approvals.Origin{Chat: author.Chat}}
		if scope.Origin.Chat == "" {
			scope.Origin.Chat = d.mainChat()
		}
	}
	if who := scope.Origin.Shared; who != nil {
		// The mail account itself is not open to them. What goes out is a paper or an answer of the
		// area that is, and to another address than the saved one only if the owner agrees.
		there := *who
		there.OwnerDecides = there.OwnerDecides || !l.Saved || scope.HoldAll
		scope = connectors.Scope{All: true, Unattended: true, HoldAll: scope.HoldAll, AskFirst: true, Origin: scope.Origin}
		scope.Origin.Shared, scope.Origin.Connection = &there, ""
	}
	about, err := json.Marshal(l.About)
	if err != nil {
		return "", err
	}
	letter := connectors.Letter{Connection: l.Connection, To: l.To, Subject: l.Subject, Text: l.Text, Reason: l.Subject, Thread: l.Thread, ReplyTo: l.ReplyTo, About: about}
	if l.Repeats {
		letter.Repeats = connectors.Reminders
	}
	for _, file := range l.Files {
		data, _, err := database.ReadFile(ctx, file.File)
		if err != nil {
			return "", err
		}
		letter.Files = append(letter.Files, connectors.LetterFile{Name: file.Name, Mime: file.Mime, Data: data})
	}
	said, err := d.accounts.Send(ctx, scope, letter)
	if errors.Is(err, connectors.ErrManyMail) && scope.Origin.Shared != nil {
		return "", shared.Refuse("several mail accounts could send this. Pass it on to your owner")
	}
	if errors.Is(err, connectors.ErrNoMail) && l.About.Case != "" {
		return "", shared.Refuse("%s. Copy the answer meanwhile, and send it yourself", err)
	}
	if errors.Is(err, connectors.ErrNoMail) {
		return "", shared.Refuse("%s. The files can be taken from the paper meanwhile", err)
	}
	return said, err
}

// openCompany makes the shared databases. Nothing is in them until it is needed.
func openCompany(home string, appStore *apps.Store, native *hostruntime.NativeHost) *companyDesk {
	store := shared.New(filepath.Join(home, "shared"))
	appStore.Shared = store
	d := &companyDesk{Service: company.New(store), apps: appStore, ready: os.DirFS(readyApps), publish: native.PublishHostEvent, looking: make(chan func(), 1)}
	store.OnChange(func(change shared.Change) { native.PublishHostEvent("shared.changed", change); d.heardOf(change) })
	d.Zone, d.Print = hostLocation, printPage
	return d
}

// connect adds what is opened later than the databases, and carries out what the cards allow.
func (d *companyDesk) connect(requests *approvals.Service, planned *scheduled.Tasks, places *topics.Service, accounts *connectors.Service, mainChat func() string) {
	d.requests, d.planned, d.topics, d.accounts, d.mainChat = requests, planned, places, accounts, mainChat
	if accounts != nil {
		accounts.UseLetters(d.Service)
		d.Send = d.send
		d.useAccounts(accounts)
	}
	requests.Register(companySetupKind, held(func(ctx context.Context, r approvals.Request, plan setupPlan) (string, error) {
		return d.carryOut(ctx, plan)
	}))
	requests.Register(companyRunKind, held(func(ctx context.Context, r approvals.Request, run heldRun) (string, error) {
		database, err := d.database(ctx, run.Database, false)
		if err != nil {
			return "", err
		}
		// The number of the request makes a repeated answer harmless.
		output, err := database.Run(ctx, run.Author, r.ID, run.Command, run.Input)
		return "Done: " + string(output), err
	}))
	requests.Register(companyDeleteKind, held(func(ctx context.Context, r approvals.Request, change heldChanges) (string, error) {
		database, err := d.database(ctx, change.Database, false)
		if err != nil {
			return "", err
		}
		_, err = database.Write(ctx, change.Author, change.Changes)
		return fmt.Sprintf("%d records were deleted.", len(change.Changes)), err
	}))
	// A command that did not go through changed nothing, because it is one transaction.
	requests.Register(companyChangeKind, held(func(ctx context.Context, r approvals.Request, change heldChanges) (string, error) {
		database, err := d.database(ctx, change.Database, false)
		if err != nil {
			return "", err
		}
		_, err = database.Write(ctx, change.Author, change.Changes)
		return fmt.Sprintf("%d records were changed.", len(change.Changes)), err
	}))
	for _, kind := range []string{companySetupKind, companyRunKind, companyDeleteKind, companyChangeKind} {
		requests.Resumes(kind)
	}
}

type heldRun struct {
	Database string          `json:"database"`
	Command  string          `json:"command"`
	Input    json.RawMessage `json:"input"`
	Author   shared.Author   `json:"author"`
}

type heldChanges struct {
	Database string            `json:"database"`
	Changes  []shared.Mutation `json:"changes"`
	Author   shared.Author     `json:"author"`
}

// held reads what a card keeps, and says that nothing was made when it fails.
func held[T any](run func(context.Context, approvals.Request, T) (string, error)) approvals.Action {
	return func(ctx context.Context, r approvals.Request) (string, error) {
		var kept T
		if err := json.Unmarshal(r.Payload, &kept); err != nil {
			return "", fmt.Errorf("%w: %w", approvals.ErrNotMade, err)
		}
		done, err := run(ctx, r, kept)
		if err != nil {
			return "", fmt.Errorf("%w: %w", approvals.ErrNotMade, err)
		}
		return done, nil
	}
}

// database opens the company, or another shared database by its name.
func (d *companyDesk) database(ctx context.Context, name string, make bool) (*shared.Database, error) {
	if name == "" || name == company.Name {
		if make {
			return d.Make(ctx)
		}
		database, err := d.Open(ctx)
		if errors.Is(err, shared.ErrNotFound) {
			return nil, errors.New("nothing is set up for a business yet. Use setup first")
		}
		return database, err
	}
	if make {
		return d.Shared.Make(ctx, name)
	}
	return d.Shared.Get(ctx, name)
}

// start brings the definitions and the Apps of what was set up to this version of Kami.
func (d *companyDesk) start(ctx context.Context) {
	if !d.Exists() {
		return
	}
	database, err := d.Open(ctx)
	if err == nil {
		var homes map[string]company.Home
		if homes, err = company.Homes(ctx, database); err == nil {
			for _, area := range company.Areas {
				if _, on := homes[area.ID]; on {
					err = errors.Join(err, d.ship(ctx, area.App, false))
				}
			}
		}
	}
	if err != nil && ctx.Err() == nil {
		slog.Error("bring the company up to date", "error", err)
	}
}

// ship installs one ready App. Again brings back one that the owner deleted.
func (d *companyDesk) ship(ctx context.Context, name string, again bool) error {
	if name == "" {
		return nil
	}
	return shipReady(ctx, d.apps, d.ready, name, again)
}

// shipReady installs or updates one of the Apps that the image has ready.
func shipReady(ctx context.Context, store *apps.Store, ready fs.FS, name string, again bool) error {
	raw, err := fs.ReadFile(ready, name+"/kami.json")
	if errors.Is(err, fs.ErrNotExist) {
		slog.Warn("this Kami has no ready App", "name", name)
		return nil
	}
	if err != nil {
		return err
	}
	var about struct{ Name string }
	if err := json.Unmarshal(raw, &about); err != nil {
		return err
	}
	files, err := fs.Sub(ready, name)
	if err != nil {
		return err
	}
	return store.Ship(ctx, apps.Shipped{Name: name, Title: about.Name, Files: files, Page: "page", Again: again, Quiet: name == "map"})
}

func (d *companyDesk) serves(r *http.Request) bool {
	return r.URL.Path == shared.Path || strings.HasPrefix(r.URL.Path, shared.Path+"/")
}

// setupPlan is what the card of the setup shows, and what happens after it.
type setupPlan struct {
	Business map[string]any `json:"business,omitempty"`
	Areas    []setupArea    `json:"areas"`
	Tasks    bool           `json:"tasks"`
	Author   shared.Author  `json:"author"`
	Chat     string         `json:"chat,omitempty"`
}

type setupArea struct {
	ID             string `json:"id"`
	Name           string `json:"name,omitempty"`
	Home           string `json:"home,omitempty"`
	Connection     string `json:"connection,omitempty"`
	ConnectionName string `json:"connectionName,omitempty"`
	Link           string `json:"link,omitempty"`
	How            string `json:"how,omitempty"`
}

func (p setupPlan) check() error {
	if len(p.Areas) == 0 && len(p.Business) == 0 {
		return errors.New("name the areas to set up")
	}
	for _, area := range p.Areas {
		if _, known := company.AreaOf(area.ID); !known {
			ids := []string{}
			for _, a := range company.Areas {
				ids = append(ids, a.ID)
			}
			return fmt.Errorf("there is no area %q. There are %s", area.ID, strings.Join(ids, ", "))
		}
		if area.Home == "outside" && (area.Connection == "" || area.ConnectionName == "") {
			return fmt.Errorf("%s: an outside home needs connection and connectionName, from the connected accounts", area.ID)
		}
	}
	return nil
}

// lines are the text of the card, one for each area.
func (p setupPlan) lines() string {
	var lines []string
	for _, area := range p.Areas {
		known, _ := company.AreaOf(area.ID)
		name, how := area.Name, area.How
		if name == "" {
			name = known.Title
		}
		if how == "" {
			how = known.Does
		}
		where := "In Kami"
		if area.Home == "outside" {
			where = "Stays in " + area.ConnectionName
		}
		lines = append(lines, name+"\n"+where+". "+how)
	}
	text := strings.Join(lines, "\n\n")
	if tasks := p.tasks(); p.Tasks && len(tasks) > 0 {
		text += "\n\nRuns by itself: " + strings.Join(tasks, ", ") + ". You can change or stop each one in Plans."
	}
	return text
}

func (p setupPlan) starters() []topics.Starter {
	var found []topics.Starter
	for _, area := range p.Areas {
		known, _ := company.AreaOf(area.ID)
		if known.Topic == "" || slices.ContainsFunc(found, func(s topics.Starter) bool { return s.Slug == known.Topic }) {
			continue
		}
		if starter, err := topics.StarterFor(known.Topic); err == nil {
			found = append(found, starter)
		}
	}
	return found
}

func (p setupPlan) tasks() []string {
	var names []string
	for _, starter := range p.starters() {
		for _, task := range starter.Tasks {
			names = append(names, task.Title)
		}
	}
	return names
}

// carryOut sets up what a plan names. Everything in it can be taken back, and doing it twice
// changes nothing.
func (d *companyDesk) carryOut(ctx context.Context, plan setupPlan) (string, error) {
	database, err := d.Make(ctx)
	if err != nil {
		return "", err
	}
	if len(plan.Business) > 0 {
		raw, err := json.Marshal(plan.Business)
		if err != nil {
			return "", err
		}
		change := shared.Mutation{ChangeID: "setup-" + clock.Now().UTC().Format(time.RFC3339Nano), Operation: "put", Collection: "business", ID: "main", Value: raw}
		if _, err := database.Write(ctx, plan.Author, []shared.Mutation{change}); err != nil {
			return "", err
		}
	}
	var done, problems []string
	homes := map[string]string{} // The topic of a starter.
	if plan.Tasks {
		for _, starter := range plan.starters() {
			topic, made, err := d.startTopic(ctx, starter, plan.Chat)
			if err != nil {
				problems = append(problems, starter.Title+": "+err.Error())
				continue
			}
			homes[starter.Slug] = topic.Slug
			if len(made) > 0 {
				done = append(done, "scheduled tasks in the topic "+topic.Title+": "+strings.Join(made, ", "))
			}
		}
	}
	for _, area := range plan.Areas {
		known, _ := company.AreaOf(area.ID)
		input, err := json.Marshal(struct {
			setupArea
			Topic string `json:"topic,omitempty"`
		}{area, homes[known.Topic]})
		if err != nil {
			return "", err
		}
		if _, err := database.Run(ctx, plan.Author, "", "area.set", input); err != nil {
			return "", err
		}
		if err := d.ship(ctx, known.App, true); err != nil {
			problems = append(problems, known.Title+": the App was not installed: "+err.Error())
			continue
		}
		if known.App != "" {
			if id, err := d.apps.ShippedID(ctx, known.App); err == nil && id != "" {
				done = append(done, fmt.Sprintf("%s with the App %s (id %s)", known.Title, known.App, id))
				continue
			}
		}
		done = append(done, known.Title)
	}
	text := "Set up: " + strings.Join(done, "; ") + "."
	if len(problems) > 0 {
		text += " Did not work: " + strings.Join(problems, "; ") + "."
	}
	return text, nil
}

// startTopic makes the topic of an area and its scheduled tasks. A topic or a task that is
// there already stays as it is.
func (d *companyDesk) startTopic(ctx context.Context, starter topics.Starter, chat string) (topics.Topic, []string, error) {
	if d.topics == nil || d.planned == nil {
		return topics.Topic{}, nil, errors.New("the scheduled tasks are not ready")
	}
	topic, err := d.topics.Create(ctx, starter.Title)
	if err != nil {
		return topic, nil, err
	}
	d.publish("topics.changed", topic)
	there, err := d.planned.List(false)
	if err != nil {
		return topic, nil, err
	}
	var made []string
	for _, task := range starter.Tasks {
		if slices.ContainsFunc(there, func(t scheduled.Task) bool { return t.Title == task.Title && t.Topic == topic.Slug }) {
			continue
		}
		change := scheduled.Change{Title: task.Title, When: task.When, Instructions: task.Instructions, AskFirst: &task.AskFirst, Topic: topic.Slug, By: "kami/company", From: chat}
		if task.When == scheduled.OnSchedule {
			change.Times = starterTimes(task, clock.Now().In(hostLocation()))
		}
		if _, err := d.planned.Set(ctx, change); err != nil {
			return topic, made, fmt.Errorf("%s: %w", task.Title, err)
		}
		made = append(made, task.Title)
	}
	return topic, made, nil
}

// starterTimes begins a suggested task on the next day in the owner's time zone.
func starterTimes(task topics.SuggestedTask, now time.Time) string {
	at, err := time.Parse("15:04", task.At)
	if err != nil {
		at = time.Date(0, 1, 1, 9, 0, 0, 0, time.UTC)
	}
	first := time.Date(now.Year(), now.Month(), now.Day()+1, at.Hour(), at.Minute(), 0, 0, now.Location())
	return fmt.Sprintf("DTSTART;TZID=%s:%s\nRRULE:%s", now.Location(), first.Format("20060102T150405"), task.Repeat)
}

// section tells the owner's agent that there is a company, in one line, and nothing without one.
func (d *companyDesk) section(ctx context.Context) []agent.RuntimeContextSection {
	if !d.Exists() {
		return nil
	}
	database, err := d.Open(ctx)
	if err != nil {
		return nil
	}
	homes, err := company.Homes(ctx, database)
	if err != nil || len(homes) == 0 {
		return nil
	}
	var areas []string
	for _, area := range company.Areas {
		home, on := homes[area.ID]
		if !on {
			continue
		}
		text := area.ID
		if home.Home == "outside" {
			text += " (in " + home.ConnectionName + ")"
		}
		areas = append(areas, text)
	}
	return []agent.RuntimeContextSection{{Name: "company", Source: "builtin:company",
		Text: "The user has a business in Kami's company database: " + strings.Join(areas, ", ") + ". For anything about its customers, sales, papers, money, complaints or marketing use the tool company, and the skill running-a-business for how. An App for the business is built over the same database."}}
}
