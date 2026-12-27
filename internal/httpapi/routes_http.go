package httpapi

import (
	"context"
	"net/http"

	"github.com/google/uuid"
	"kami/internal/accountsettings"
)

// RoutesOptions serve the owner's choice of harness. They work without any CLI, since
// the native route needs none.
type RoutesOptions struct {
	// View returns the ranked catalog, for one chat if chat is not empty.
	View func(chat string) any
	// Save replaces the account-wide choices; it keeps the chat overrides.
	Save func(ctx context.Context, routes accountsettings.Routes) error
	// SaveChat overrides one chat; a zero route returns it to native. It returns
	// ErrNoAgentChat for a chat that is not the owner's. A running turn finishes first.
	SaveChat func(ctx context.Context, chat string, route accountsettings.Route) error
	// Answer delivers the owner's answer to a question of a chat's harness. May be nil.
	Answer func(ctx context.Context, chat, question, answer string) error
}

func (o RoutesOptions) enabled() bool { return o.View != nil && o.Save != nil && o.SaveChat != nil }

func (o RoutesOptions) register(mux *http.ServeMux) {
	handle := func(pattern string, serve func(http.ResponseWriter, *http.Request) error) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			if err := serve(w, r); err != nil && r.Context().Err() == nil {
				agentsError(w, err)
			}
		})
	}
	handle("GET /v1/agents/routes", func(w http.ResponseWriter, r *http.Request) error {
		chat := r.URL.Query().Get("chat")
		if chat != "" && uuid.Validate(chat) != nil {
			return invalidAgents("chat must be a chat id")
		}
		writeSessionJSON(w, http.StatusOK, o.View(chat))
		return nil
	})
	handle("PUT /v1/agents/routes", func(w http.ResponseWriter, r *http.Request) error {
		var in struct {
			Default      accountsettings.Route       `json:"default"`
			Automatic    bool                        `json:"automatic"`
			Fixed        bool                        `json:"fixed"`
			Alternatives []accountsettings.Route     `json:"alternatives"`
			Preferences  accountsettings.Preferences `json:"preferences"`
		}
		if err := agentsInput(w, r, &in); err != nil {
			return err
		}
		routes := accountsettings.Routes{Default: in.Default, Automatic: in.Automatic, Fixed: in.Fixed, Alternatives: in.Alternatives, Preferences: in.Preferences}
		if err := routes.Validate(); err != nil {
			return invalidAgents(err.Error())
		}
		if len(routes.Alternatives) > 16 {
			return invalidAgents("at most 16 alternatives")
		}
		if err := o.Save(r.Context(), routes); err != nil {
			return err
		}
		writeSessionJSON(w, http.StatusOK, o.View(""))
		return nil
	})
	handle("PUT /v1/agents/routes/chats/{id}", func(w http.ResponseWriter, r *http.Request) error {
		chat := r.PathValue("id")
		if uuid.Validate(chat) != nil {
			return ErrNoAgentChat
		}
		var route accountsettings.Route
		if err := agentsInput(w, r, &route); err != nil {
			return err
		}
		if err := route.Validate(); err != nil {
			return invalidAgents(err.Error())
		}
		if err := o.SaveChat(r.Context(), chat, route); err != nil {
			return err
		}
		writeSessionJSON(w, http.StatusOK, o.View(chat))
		return nil
	})
	if o.Answer != nil {
		handle("POST /v1/agents/routes/chats/{id}/questions/{question}", func(w http.ResponseWriter, r *http.Request) error {
			chat := r.PathValue("id")
			if uuid.Validate(chat) != nil {
				return ErrNoAgentChat
			}
			var in struct {
				Answer string `json:"answer"`
			}
			if err := agentsInput(w, r, &in); err != nil {
				return err
			}
			if err := o.Answer(r.Context(), chat, r.PathValue("question"), in.Answer); err != nil {
				return err
			}
			writeSessionJSON(w, http.StatusOK, o.View(chat))
			return nil
		})
	}
}
