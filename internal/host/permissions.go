package host

import (
	"cmp"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"time"

	"kami/internal/approvals"
	"kami/internal/apps"
	"kami/internal/channels"
	"kami/internal/connectors"
	"kami/internal/mcpclient"
	mcpconfig "kami/mcp"
)

const permissionsPath = "/v1/permissions"

// How far a permission reaches, the farthest first.
const (
	reachFree  = "free" // changes something without asking
	reachAsks  = "asks" // asks before what cannot be undone
	reachReads = "reads"
)

// permission is something that Kami, an app or a person may do now. Each kind is changed
// through the route of the part that owns it: /v1/connectors/{id}, /v1/apps/{id}/grants,
// /v1/apps/{id}/fetch-permissions and /v1/channels/rules/{id}.
type permission struct {
	Kind  string `json:"kind"` // account, server, app, site, person or task
	ID    string `json:"id"`   // of the account, server, app or rule
	Title string `json:"title"`
	Reach string `json:"reach"`

	Service string `json:"service,omitempty"` // of an account
	Account string `json:"account,omitempty"`
	Access  string `json:"access,omitempty"`
	Shell   bool   `json:"shell,omitempty"` // command-line tools get its token as well

	Grants  *apps.Grants `json:"grants,omitempty"` // of an app
	Address string       `json:"address,omitempty"`

	Sentence string    `json:"sentence,omitempty"` // of a rule for a person
	Until    time.Time `json:"until,omitzero"`

	Always  string `json:"always,omitempty"`  // what a scheduled task may do each time
	Message bool   `json:"message,omitempty"` // Always is who gets its messages
	// Anywhere names what Kami may do in an account in every chat, with a word that clients
	// know. Always says the same in English, for apps that do not. Title is then the account.
	Anywhere string `json:"anywhere,omitempty"`
}

// everywhere says what the owner allowed in all of their work.
var everywhere = map[string]string{"events": "Add and change calendar events without guests"}

// permissionsDesk reads what is in force from the parts that own it. It changes nothing.
type permissionsDesk struct {
	approvals   *approvals.Service
	connections func() ([]connectors.Connection, error)
	servers     func() []mcpconfig.ManagedServerView
	registered  func(name, owner string) bool
	apps        *apps.Store
	market      func(ctx context.Context, app string) (bool, error)
	rules       func() ([]channels.Rule, error)
	taskTitles  func() (map[string]string, error)
}

func (d permissionsDesk) list(ctx context.Context) ([]permission, error) {
	var out []permission
	accounts, problems := d.connections()
	for _, c := range accounts {
		reach := map[string]string{connectors.Write: reachFree, connectors.Ask: reachAsks}[c.Access]
		out = append(out, permission{Kind: "account", ID: c.ID, Title: c.Name, Reach: cmp.Or(reach, reachReads), Service: c.Service, Account: c.Account, Access: c.Access, Shell: c.Shell})
	}
	for _, server := range d.servers() {
		if server.Configured && !d.registered(server.Name, mcpclient.ConnectionOwner) {
			out = append(out, permission{Kind: "server", ID: server.Name, Title: server.Name, Reach: reachAsks})
		}
	}
	all, err := d.apps.List(ctx)
	problems = errors.Join(problems, err)
	for _, app := range all {
		market, err := d.market(ctx, app.ID)
		if err == nil && market {
			var grants apps.Grants
			if grants, err = d.apps.Grants(ctx, app.ID); err == nil && (grants.AllowAsk || grants.AllowJobs || len(grants.NetworkOrigins)+len(grants.Connections) > 0) {
				reach := reachReads
				if grants.AllowConnectionWrites && len(grants.Connections) > 0 {
					reach = reachFree
				}
				out = append(out, permission{Kind: "app", ID: app.ID, Title: app.Title, Reach: reach, Grants: &grants})
			}
		}
		addresses, addressErr := d.apps.FetchPermissions(ctx, app.ID)
		problems = errors.Join(problems, err, addressErr)
		for _, address := range addresses {
			if address.AllowChanges {
				out = append(out, permission{Kind: "site", ID: app.ID, Title: app.Title, Reach: reachFree, Address: address.Address})
			}
		}
	}
	rules, err := d.rules()
	for _, rule := range rules {
		reach := reachAsks
		if rule.Decides {
			reach = reachFree
		}
		out = append(out, permission{Kind: "person", ID: rule.ID, Title: rule.Person, Reach: reach, Sentence: rule.Sentence, Until: rule.Until})
	}
	standing, standingErr := d.approvals.Standing()
	if err = errors.Join(err, standingErr); len(standing) > 0 {
		titles, titlesErr := d.taskTitles()
		err = errors.Join(err, titlesErr)
		for _, g := range standing {
			if g.Everywhere {
				if i := slices.IndexFunc(accounts, func(c connectors.Connection) bool { return c.ID == g.Connection }); i >= 0 {
					out = append(out, permission{Kind: "task", ID: g.ID, Title: accounts[i].Name, Account: accounts[i].Account, Reach: reachFree, Always: cmp.Or(everywhere[g.Name], g.Name), Anywhere: g.Name})
				}
				continue
			}
			// That of a task that is gone can never be used again, because ids are not.
			if titles[g.Task] != "" {
				out = append(out, permission{Kind: "task", ID: g.ID, Title: titles[g.Task], Reach: reachFree, Always: g.Name, Message: g.Message})
			}
		}
	}
	order := []string{reachFree, reachAsks, reachReads}
	slices.SortStableFunc(out, func(a, b permission) int {
		return cmp.Or(slices.Index(order, a.Reach)-slices.Index(order, b.Reach), strings.Compare(strings.ToLower(a.Title), strings.ToLower(b.Title)))
	})
	return out, errors.Join(problems, err)
}

func (d permissionsDesk) handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", http.MethodGet)
			settingsError(w, http.StatusMethodNotAllowed, "method_not_allowed")
			return
		}
		rows, err := d.list(r.Context())
		typed, typedErr := d.approvals.TypedYes()
		// A list with something missing would tell the owner that it is not allowed.
		if err = errors.Join(err, typedErr); err != nil {
			slog.Error("list what Kami may do", "error", err)
			settingsError(w, http.StatusServiceUnavailable, "storage_unavailable")
			return
		}
		settingsJSON(w, http.StatusOK, map[string]any{"permissions": append([]permission{}, rows...), "typedYes": typed})
	})
}
