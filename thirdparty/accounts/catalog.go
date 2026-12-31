package accounts

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"maps"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"slices"
	"strings"
	"time"
)

// Item is one thing an account contains. Fetch fills in what the listing did
// not include, and runs only when Version differs from the indexed one.
type Item struct {
	ID, Version, Title, URL, Author, Text string
	At                                    time.Time
	// Edited is when the provider last changed the item, independently of At.
	Edited time.Time
	// Series identifies a recurring calendar series in the same namespace as ID.
	// Separate occurrences keep their own IDs and times.
	Series string
	// Ends is the end of a calendar entry, whose start is At. Of a WholeDay entry only
	// the dates count, and Ends is the day after the last.
	Ends     time.Time
	WholeDay bool
	// Free says that a calendar entry takes none of the owner's time.
	Free  bool
	Fetch func(context.Context, *Item) error
	// Record is what the item is in the data of the business, or nil.
	Record *Record
}

// Record is an item as a record of a collection in docs/company-data.md, such as an invoice in
// papers. A field that links to another record has the ID of that item.
type Record struct {
	Collection string                     `json:"collection"`
	Value      map[string]json.RawMessage `json:"value"`
}

// Source is one collection that can be searched, such as mail or files.
type Source struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Records are the collections that its items belong to, if they say so.
	Records []string `json:"records,omitempty"`
	// Since says that the listing can begin with what changed after Client.Since.
	Since bool `json:"since,omitempty"`
	// List passes on every item, the newest first where the service can sort.
	// It stops and returns the error when emit fails.
	List func(ctx context.Context, c *Client, emit func(Item) error) error `json:"-"`
	// Recent says that the listing goes back only for some time. What it no longer has is
	// kept then, because it is only older.
	Recent bool `json:"recent,omitempty"`
}

type Field struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	// Secret fields are stored with the credentials and never shown again.
	Secret      bool   `json:"secret,omitempty"`
	Optional    bool   `json:"optional,omitempty"`
	Default     string `json:"default,omitempty"`
	Placeholder string `json:"placeholder,omitempty"`
	// Filled fields get their value from the sign-in. Nobody is asked for them.
	Filled bool `json:"filled,omitempty"`
	// Env is the variable that command-line tools read this value from.
	Env []string `json:"-"`
}

// Service describes how to connect one service.
type Service struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Category string `json:"category"`
	About    string `json:"about"`
	// Fields are what the user enters. Services with OAuth ask for the
	// application's identity here and then for a sign-in.
	Fields []Field  `json:"fields,omitempty"`
	Steps  []string `json:"steps,omitempty"`
	Help   string   `json:"help,omitempty"`
	OAuth  *OAuth   `json:"-"`
	// MCP is the service's own tool server, where signing in needs no setup.
	MCP     string   `json:"-"`
	Sources []Source `json:"sources,omitempty"`
	// Every is the least time between two looks at a source, for a service that allows few
	// requests. Zero leaves it to the kind of source.
	Every time.Duration `json:"-"`
	// ReadOnly says that Kami can change nothing here, whatever the owner allows.
	ReadOnly bool `json:"readOnly,omitempty"`

	// Hosts take requests to the service's web API. Mail servers have none.
	Hosts  []string          `json:"-"`
	Header map[string]string `json:"-"`
	// Guide tells the agent which API it is calling.
	Guide string `json:"-"`
	// Reads are paths where a POST only looks something up.
	Reads []string `json:"-"`
	// GraphQL is the path where a POST changes something only if it contains a
	// mutation.
	GraphQL string `json:"-"`
	// SafeGets lists the only GET paths that change nothing, for a service that
	// accepts every operation as a GET.
	SafeGets []string `json:"-"`
	// Undo lists the changes that can be undone, so they need no approval. All
	// others do.
	Undo []Change                                      `json:"-"`
	Sign func(values map[string]string, h http.Header) `json:"-"`
	// Whoami names the account, which also proves that the sign-in works.
	Whoami func(context.Context, *Client) (string, error) `json:"-"`

	// Plugin is set for a service that is not built in.
	Plugin *Plugin `json:"plugin,omitempty"`
	// Session is how the entered values become a token that has to be renewed.
	Session *SessionForm `json:"-"`
	// Profile is how the account looks there.
	Profile func(context.Context, *Client) (Profile, error) `json:"-"`
	// Poster publishes posts, on a social network.
	Poster *Poster `json:"-"`
	// Actions are what a plugin can do in the account.
	Actions []Action `json:"actions,omitempty"`
	// Local accepts a server in the owner's own network as the field "site".
	Local bool `json:"local,omitempty"`

	readsIf []ReadsIf
	act     func(context.Context, *Client, Action, json.RawMessage, *Run) (json.RawMessage, error)

	tokenQuery      string
	tokenJSON       string
	signed          *Signed
	methodParameter string
}

// Asked are the fields that the owner fills in.
func (s Service) Asked() []Field {
	return slices.DeleteFunc(slices.Clone(s.Fields), func(f Field) bool { return f.Filled })
}

func (s Service) sign(values map[string]string, token string, h http.Header) {
	if s.tokenQuery != "" {
		return // It goes into the address.
	}
	if signedIn := s.OAuth != nil || s.Session != nil; s.Sign != nil {
		if signedIn { // {token} is the one that the sign-in gave.
			values = maps.Clone(values)
			values["token"] = token
		}
		s.Sign(values, h)
	} else if s.tokenJSON != "" {
		return
	} else if signedIn {
		h.Set("Authorization", "Bearer "+token)
	} else {
		h.Set("Authorization", "Bearer "+values["token"])
	}
}

func signHeader(name string) func(map[string]string, http.Header) {
	return func(values map[string]string, h http.Header) { h.Set(name, values["token"]) }
}

// whoami reads the first of paths that has a value in the answer of address.
func whoami(address string, paths ...string) func(context.Context, *Client) (string, error) {
	return func(ctx context.Context, c *Client) (string, error) {
		var out any
		if err := c.get(ctx, strings.ReplaceAll(address, "{site}", c.Values["site"]), nil, &out); err != nil {
			return "", err
		}
		return pick(out, paths), nil
	}
}

func whoamiGraphQL(address, query string, paths ...string) func(context.Context, *Client) (string, error) {
	return func(ctx context.Context, c *Client) (string, error) {
		var out any
		if err := c.graphql(ctx, address, query, nil, &out); err != nil {
			return "", err
		}
		return pick(out, paths), nil
	}
}

func pick(value any, paths []string) string {
	for _, path := range paths {
		here := value
		for _, key := range strings.Split(path, ".") {
			if list, ok := here.([]any); ok && len(list) > 0 {
				here = list[0]
			}
			object, _ := here.(map[string]any)
			here = object[key]
		}
		if text, _ := here.(string); text != "" {
			return clip(text, 100)
		}
	}
	return ""
}

func token(label string, env ...string) Field {
	return Field{ID: "token", Label: label, Secret: true, Env: env}
}

// Redirect is where the browser returns after sign-in. Services want the
// address registered in advance, so it is fixed.
const Redirect = "http://localhost:47215/callback"

var appFields = []Field{{ID: "clientId", Label: "Client ID"}, {ID: "clientSecret", Label: "Client secret", Secret: true}}

// mailFields describe a mail server that is reached over TLS from the first byte.
func mailFields(host, port string) []Field {
	return []Field{{ID: "host", Label: "Mail server", Placeholder: host}, {ID: "port", Label: "Port", Default: port, Placeholder: port},
		{ID: "username", Label: "Username", Placeholder: "you@example.com"}, {ID: "password", Label: "Password or app password", Secret: true}}
}

// Catalog lists the services in the order clients show them.
var Catalog = []Service{
	{ID: "spotify", Name: "Spotify", Category: "Music", About: "Saved tracks, top tracks, search and private playlists",
		Fields: []Field{{ID: "clientId", Label: "Client ID"}},
		Help:   "https://developer.spotify.com/dashboard",
		Steps: []string{
			"Create your own Spotify app in the developer dashboard. The app owner needs Spotify Premium.",
			"Enable Web API and register http://127.0.0.1:47215/callback as the redirect URI. Enter only your client ID; no client secret is needed.",
			"Sign in with your app's owner account. Kami starts with read access; private playlist changes are a choice in Settings.",
		},
		OAuth: &OAuth{Authorize: "https://accounts.spotify.com/authorize", Token: "https://accounts.spotify.com/api/token", SecretOptional: true,
			Redirect: "http://127.0.0.1:47215/callback",
			Read:     []string{"user-library-read", "user-top-read", "user-read-recently-played", "playlist-read-private"},
			Write:    []string{"user-library-read", "user-top-read", "user-read-recently-played", "playlist-read-private", "playlist-modify-private"}},
		Hosts:   []string{"api.spotify.com"},
		Guide:   "Spotify Web API https://api.spotify.com/v1. Metadata only: GET /me/tracks (saved library), /me/top/tracks, /me/playlists; GET /search?q=...&type=track&limit=10. GET /me/player/recently-played?limit=50 has the tracks last played, each with played_at, also those that Spotify played by itself after a playlist; 50 at most, no podcasts. If only that one answers 403, the sign-in is older than this permission: ask the user to choose Sign in again for Spotify under Connectors. A playlist takes two calls: POST /me/playlists {name,description,public:false}, always with a description of a few words, because Spotify shows the word null without one; then POST /playlists/{id}/items {uris:[...]} with up to 100 track URIs in order. The answers show that it worked, and one GET /playlists/{id}?fields=name,description,items.total is check enough. Do not page through the owner's playlists to look for one of the same name. public:false only keeps it off the owner's profile: whoever has the link can still open it, and no request can change that. Do not try; say in one sentence that Make private in the playlist's ⋯ menu in Spotify does. Creating a public or collaborative playlist and deleting need the owner's approval. Spotify allows few requests, so make no more than you need. No playback, audio downloads, recommendations or audio-features endpoints.",
		Sources: []Source{{ID: "library", Name: "Saved tracks", List: listSpotifyLibrary}, {ID: "top", Name: "Top tracks", List: listSpotifyTop}},
		Every:   12 * time.Hour,
		Undo:    spotifyChanges,
		Whoami:  whoami("https://api.spotify.com/v1/me", "account_id")},
	{ID: "google", Name: "Google", Category: "Mail, calendar and files", About: "Gmail, Calendar, Drive, Docs, Sheets and Slides", Fields: appFields,
		Help: "https://console.cloud.google.com/auth/clients",
		Steps: []string{
			"Create a Google Cloud project. Enable the Gmail, Calendar, Drive, Docs, Sheets and Slides APIs.",
			"In Google Auth Platform, choose Personal mode. Use the Google account that created this app.",
			"Create a Desktop app OAuth client. Enter its client ID and secret. Sign-in returns to the address below.",
		},
		OAuth: &OAuth{Authorize: "https://accounts.google.com/o/oauth2/v2/auth", Token: "https://oauth2.googleapis.com/token",
			Read: []string{"openid", "email"}, Parts: googleParts,
			Extra: map[string]string{"access_type": "offline", "prompt": "consent"}},
		Hosts:   []string{"gmail.googleapis.com", "www.googleapis.com", "docs.googleapis.com", "sheets.googleapis.com", "slides.googleapis.com", "openidconnect.googleapis.com"},
		Guide:   "Gmail https://gmail.googleapis.com/gmail/v1/users/me (send: POST /messages/send with {raw: base64url RFC 822, threadId for an answer}; write text/plain, so that the user can edit the mail before it goes out), Calendar https://www.googleapis.com/calendar/v3, Drive https://www.googleapis.com/drive/v3, Docs https://docs.googleapis.com/v1, Sheets https://sheets.googleapis.com/v4, Slides https://slides.googleapis.com/v1",
		Reads:   []string{"/calendar/v3/freeBusy"},
		Sources: []Source{{ID: "mail", Name: "Gmail", List: listGmail}, {ID: "calendar", Name: "Calendar", List: listGoogleCalendar}, {ID: "files", Name: "Drive", List: listDrive}},
		Undo:    googleChanges,
		Whoami:  whoami("https://openidconnect.googleapis.com/v1/userinfo", "email")},
	{ID: "microsoft", Name: "Microsoft 365", Category: "Mail, calendar and files", About: "Outlook mail and calendar, and OneDrive",
		Fields: []Field{{ID: "clientId", Label: "Application (client) ID"}, {ID: "tenant", Label: "Tenant", Optional: true, Default: "common", Placeholder: "common"}},
		Help:   "https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade",
		Steps: []string{
			"Register an application in Microsoft Entra. Choose accounts in any organization and personal accounts, unless only your organization should sign in.",
			"Under Authentication, add the platform Mobile and desktop applications with the redirect address below, and allow public client flows.",
			"Enter the application ID here. A company account may need its administrator's approval.",
		},
		OAuth: &OAuth{Authorize: "https://login.microsoftonline.com/{tenant}/oauth2/v2.0/authorize", Token: "https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token", SecretOptional: true,
			Read: []string{"offline_access", "User.Read"}, Parts: microsoftParts},
		Hosts:   []string{"graph.microsoft.com"},
		Guide:   "Microsoft Graph https://graph.microsoft.com/v1.0 (/me/messages, /me/events, /me/drive). Send: POST /me/sendMail {message:{subject,body:{contentType:\"Text\",content},toRecipients:[{emailAddress:{address}}]}}. Answer: POST /me/messages/{id}/reply {message:{toRecipients:[…]},comment}, always with the recipients. With exactly these fields the user can edit the mail before it goes out",
		Reads:   []string{"/v1.0/search/query", "/v1.0/me/calendar/getSchedule"},
		Sources: []Source{{ID: "mail", Name: "Outlook mail", List: listOutlook}, {ID: "calendar", Name: "Outlook calendar", List: listOutlookCalendar}, {ID: "files", Name: "OneDrive", List: listOneDrive}},
		Undo:    microsoftChanges,
		Whoami:  whoami(graph+"/me", "mail", "userPrincipalName")},
	{ID: "imap", Name: "IMAP mail", Category: "Mail, calendar and files", About: "Incoming mail from any provider that offers IMAP", Fields: mailFields("imap.example.com", "993"),
		Steps: []string{
			"Find the IMAP server in your mail provider's help pages. Some providers need IMAP turned on in their settings first.",
			"Enter your username, which is often your full address. If your provider uses two-step sign-in, create an app password and enter that one.",
		},
		ReadOnly: true,
		Sources:  []Source{{ID: "mail", Name: "Mail", List: listIMAP}},
		Whoami:   whoamiIMAP},
	{ID: "pop3", Name: "POP3 mail", Category: "Mail, calendar and files", About: "Incoming mail from a provider without IMAP", Fields: mailFields("pop.example.com", "995"),
		Steps: []string{
			"Use this only if your provider has no IMAP. POP3 shows the inbox and no other folders. Find the POP3 server in your mail provider's help pages.",
			"Enter your username, which is often your full address. If your provider uses two-step sign-in, create an app password and enter that one.",
		},
		ReadOnly: true,
		Sources:  []Source{{ID: "mail", Name: "Mail", List: listPOP3}},
		Whoami:   whoamiPOP3},
	{ID: "dropbox", Name: "Dropbox", Category: "Files", About: "Files and folders",
		Fields: []Field{{ID: "clientId", Label: "App key"}, {ID: "clientSecret", Label: "App secret", Secret: true, Optional: true}},
		Help:   "https://www.dropbox.com/developers/apps",
		Steps: []string{
			"Create an app with scoped access and access to your full Dropbox.",
			"Add the redirect address below. Under Permissions, turn on account_info.read, files.metadata.read and files.content.read, and files.content.write if Kami may change files.",
			"Enter the app key here.",
		},
		OAuth: &OAuth{Authorize: "https://www.dropbox.com/oauth2/authorize", Token: "https://api.dropboxapi.com/oauth2/token", SecretOptional: true,
			Read:  []string{"account_info.read", "files.metadata.read", "files.content.read"},
			Write: []string{"account_info.read", "files.metadata.read", "files.content.read", "files.metadata.write", "files.content.write"},
			Extra: map[string]string{"token_access_type": "offline"}},
		Hosts:   []string{"api.dropboxapi.com", "content.dropboxapi.com"},
		Guide:   "Dropbox API v2: POST JSON to https://api.dropboxapi.com/2/files/...; POST https://content.dropboxapi.com/2/files/download or /upload with arguments in the Dropbox-API-Arg header",
		Reads:   []string{"/2/files/list_folder", "/2/files/list_folder/continue", "/2/files/search_v2", "/2/files/search/continue_v2", "/2/files/get_metadata", "/2/files/list_revisions", "/2/files/download", "/2/files/export", "/2/files/get_preview", "/2/sharing/list_shared_links", "/2/users/get_current_account"},
		Sources: []Source{{ID: "files", Name: "Files", List: listDropbox}},
		Undo:    dropboxChanges,
		Whoami: func(ctx context.Context, c *Client) (string, error) {
			var out struct{ Email string }
			// This call takes no arguments, and null is how to say so.
			err := c.post(ctx, "https://api.dropboxapi.com/2/users/get_current_account", nil, &out)
			return out.Email, err
		}},
	{ID: "box", Name: "Box", Category: "Files", About: "Files and folders", Fields: appFields,
		Help: "https://app.box.com/developers/console",
		Steps: []string{
			"Create a custom app with user authentication (OAuth 2.0).",
			"Add the redirect address below and allow reading files, and writing files if Kami may change them.",
			"Enter the client ID and secret here.",
		},
		OAuth:   &OAuth{Authorize: "https://account.box.com/api/oauth2/authorize", Token: "https://api.box.com/oauth2/token"},
		Hosts:   []string{"api.box.com", "upload.box.com"},
		Guide:   "Box API https://api.box.com/2.0",
		Sources: []Source{{ID: "files", Name: "Files", List: listBox}},
		Undo:    boxChanges,
		Whoami:  whoami("https://api.box.com/2.0/users/me", "login", "name")},
	{ID: "github", Name: "GitHub", Category: "Code", About: "Repositories, issues and pull requests",
		Fields: []Field{token("Personal access token", "GH_TOKEN", "GITHUB_TOKEN")}, Help: "https://github.com/settings/personal-access-tokens/new",
		Steps:   []string{"Create a personal access token for the repositories Kami should see. A fine-grained token covers one owner; a classic token with the repo scope covers everything you can open."},
		Hosts:   []string{"api.github.com"},
		Header:  map[string]string{"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"},
		GraphQL: "/graphql",
		Guide:   "GitHub REST https://api.github.com (code search: GET /search/code?q=) and GraphQL https://api.github.com/graphql",
		Sources: []Source{{ID: "issues", Name: "Issues and pull requests", List: listGitHubIssues}, {ID: "repositories", Name: "Repositories", List: listGitHubRepositories}},
		Undo:    githubChanges,
		Whoami:  whoami("https://api.github.com/user", "login")},
	{ID: "gitlab", Name: "GitLab", Category: "Code", About: "Projects, issues and merge requests", MCP: "https://gitlab.com/api/v4/mcp",
		Fields:  []Field{{ID: "site", Label: "Server", Default: "gitlab.com", Placeholder: "gitlab.com", Env: []string{"GITLAB_HOST"}}, token("Personal access token", "GITLAB_TOKEN")},
		Help:    "https://gitlab.com/-/user_settings/personal_access_tokens",
		Steps:   []string{"Create a personal access token with the scope read_api, or api if Kami may make changes."},
		Hosts:   []string{"{site}"},
		Sign:    signHeader("Private-Token"),
		Guide:   "GitLab REST https://{site}/api/v4",
		Sources: []Source{{ID: "work", Name: "Projects, issues and merge requests", List: listGitLab}},
		Undo:    gitlabChanges,
		Whoami:  whoami("https://{site}/api/v4/user", "username")},
	{ID: "linear", Name: "Linear", Category: "Tasks and projects", About: "Issues, projects and documents", MCP: "https://mcp.linear.app/mcp",
		Fields:  []Field{token("API key", "LINEAR_API_KEY")},
		Help:    "https://linear.app/settings/account/security",
		Steps:   []string{"Create a personal API key under Security & access. Give it read access, and write access if Kami may make changes."},
		Hosts:   []string{"api.linear.app"},
		Sign:    signHeader("Authorization"),
		GraphQL: "/graphql",
		Guide:   "Linear GraphQL: POST {query, variables} to " + linearAPI,
		Sources: []Source{{ID: "issues", Name: "Issues", List: listLinearIssues}, {ID: "documents", Name: "Projects and documents", List: listLinearDocuments}},
		Undo:    linearChanges,
		Whoami:  whoamiGraphQL(linearAPI, "{viewer{email name}}", "viewer.email", "viewer.name")},
	{ID: "trello", Name: "Trello", Category: "Tasks and projects", About: "Boards and cards", MCP: "https://mcp.trello.com/v1",
		Fields: []Field{{ID: "key", Label: "API key", Secret: true, Env: []string{"TRELLO_API_KEY"}}, token("Token", "TRELLO_TOKEN")},
		Help:   "https://trello.com/power-ups/admin",
		Steps:  []string{"Create a Power-Up, open its API key page and copy the API key.", "Follow the Token link next to the key, allow access and copy the token."},
		Hosts:  []string{"api.trello.com"},
		Sign: func(v map[string]string, h http.Header) {
			h.Set("Authorization", `OAuth oauth_consumer_key="`+v["key"]+`", oauth_token="`+v["token"]+`"`)
		},
		Guide:   "Trello REST https://api.trello.com/1",
		Sources: []Source{{ID: "cards", Name: "Cards", List: listTrello}},
		Undo:    trelloChanges,
		Whoami:  whoami("https://api.trello.com/1/members/me", "username", "fullName")},
	{ID: "notion", Name: "Notion", Category: "Notes and documents", About: "Pages and databases", MCP: "https://mcp.notion.com/mcp",
		Fields:  []Field{token("Integration secret", "NOTION_API_KEY", "NOTION_API_TOKEN")},
		Help:    "https://www.notion.so/profile/integrations",
		Steps:   []string{"Create an internal integration and copy its secret.", "In Notion, open each page Kami should see and add the integration under Connections. Pages below it are included."},
		Hosts:   []string{"api.notion.com"},
		Header:  map[string]string{"Notion-Version": "2022-06-28"},
		Guide:   "Notion API https://api.notion.com/v1, version 2022-06-28",
		Reads:   []string{"/v1/search", "/v1/databases/*/query"},
		Sources: []Source{{ID: "pages", Name: "Pages", List: listNotion}},
		Undo:    notionChanges,
		Whoami:  whoami("https://api.notion.com/v1/users/me", "bot.workspace_name", "name")},
	{ID: "atlassian", Name: "Jira and Confluence", Category: "Tasks and projects", About: "Jira issues and Confluence pages", MCP: "https://mcp.atlassian.com/v2/mcp",
		Fields: []Field{{ID: "site", Label: "Site", Placeholder: "example.atlassian.net", Env: []string{"JIRA_SITE", "ATLASSIAN_SITE"}}, {ID: "email", Label: "Email address", Env: []string{"JIRA_EMAIL", "ATLASSIAN_EMAIL"}}, token("API token", "JIRA_API_TOKEN", "ATLASSIAN_API_TOKEN")},
		Help:   "https://id.atlassian.com/manage-profile/security/api-tokens",
		Steps:  []string{"Create an API token without scopes. It can do what your account can do."},
		Hosts:  []string{"{site}"},
		Sign: func(v map[string]string, h http.Header) {
			h.Set("Authorization", "Basic "+base64.StdEncoding.EncodeToString([]byte(v["email"]+":"+v["token"])))
		},
		Guide:   "Jira https://{site}/rest/api/3, Confluence https://{site}/wiki/api/v2",
		Reads:   []string{"/rest/api/3/search/jql", "/rest/api/3/jql/parse"},
		Sources: []Source{{ID: "issues", Name: "Jira issues", List: listJira}, {ID: "pages", Name: "Confluence pages", List: listConfluence}},
		Undo:    atlassianChanges,
		Whoami:  whoami("https://{site}/rest/api/3/myself", "emailAddress", "displayName")},
	{ID: "asana", Name: "Asana", Category: "Tasks and projects", About: "Your tasks and projects",
		Fields:  []Field{token("Personal access token", "ASANA_ACCESS_TOKEN")},
		Help:    "https://app.asana.com/0/my-apps",
		Steps:   []string{"Create a personal access token in the developer console."},
		Hosts:   []string{"app.asana.com"},
		Guide:   "Asana REST https://app.asana.com/api/1.0",
		Sources: []Source{{ID: "tasks", Name: "Tasks assigned to you", List: listAsana}},
		Undo:    asanaChanges,
		Whoami:  whoami("https://app.asana.com/api/1.0/users/me", "data.email", "data.name")},
	{ID: "todoist", Name: "Todoist", Category: "Tasks and projects", About: "Tasks and projects", MCP: "https://ai.todoist.net/mcp",
		Fields:  []Field{token("API token", "TODOIST_API_TOKEN")},
		Help:    "https://app.todoist.com/app/settings/integrations/developer",
		Steps:   []string{"Copy the API token from the developer settings."},
		Hosts:   []string{"api.todoist.com"},
		Guide:   "Todoist API https://api.todoist.com/api/v1",
		Sources: []Source{{ID: "tasks", Name: "Open tasks", List: listTodoist}},
		Undo:    todoistChanges,
		Whoami:  whoami("https://api.todoist.com/api/v1/user", "email", "full_name")},
	{ID: "clickup", Name: "ClickUp", Category: "Tasks and projects", About: "Tasks and lists", MCP: "https://mcp.clickup.com/mcp",
		Fields:  []Field{token("API token", "CLICKUP_API_TOKEN")},
		Help:    "https://app.clickup.com/settings/apps",
		Steps:   []string{"Generate a personal API token under Apps."},
		Hosts:   []string{"api.clickup.com"},
		Sign:    signHeader("Authorization"),
		Guide:   "ClickUp API https://api.clickup.com/api/v2",
		Sources: []Source{{ID: "tasks", Name: "Tasks", List: listClickUp}},
		Undo:    clickupChanges,
		Whoami:  whoami("https://api.clickup.com/api/v2/user", "user.email", "user.username")},
	{ID: "airtable", Name: "Airtable", Category: "Notes and documents", About: "Bases and records", MCP: "https://mcp.airtable.com/mcp",
		Fields:  []Field{token("Personal access token", "AIRTABLE_API_KEY")},
		Help:    "https://airtable.com/create/tokens",
		Steps:   []string{"Create a token with the scopes data.records:read, schema.bases:read and user.email:read, and add the bases Kami should see. Add data.records:write if Kami may make changes."},
		Hosts:   []string{"api.airtable.com"},
		Guide:   "Airtable API https://api.airtable.com/v0",
		Reads:   []string{"/v0/*/*/listRecords"},
		Sources: []Source{{ID: "records", Name: "Records", List: listAirtable}},
		Undo:    airtableChanges,
		Whoami:  whoami("https://api.airtable.com/v0/meta/whoami", "email", "id")},
	{ID: "slack", Name: "Slack search", Category: "Messages", About: "Your own messages and channels. To let Kami take part in channels, use Channels instead.",
		Fields:   []Field{token("User token", "SLACK_USER_TOKEN")},
		Help:     "https://api.slack.com/apps",
		Steps:    []string{"Create a Slack app and add the user token scopes search:read, channels:history, channels:read, groups:history, groups:read, im:history, im:read and users:read.", "Install it to your workspace and copy the User OAuth Token, which starts with xoxp-."},
		Hosts:    []string{"slack.com"},
		SafeGets: []string{"/api/search.*", "/api/*.list", "/api/*.info", "/api/*.history", "/api/*.replies", "/api/*.members", "/api/*.get", "/api/users.lookupByEmail", "/api/auth.test"},
		Guide:    "Slack Web API https://slack.com/api as the user (search: GET /search.messages?query=). Write: POST /chat.postMessage {channel,text,thread_ts}; with exactly these fields the user can edit the text before it goes out",
		Whoami: func(ctx context.Context, c *Client) (string, error) {
			// Slack reports failures with status 200.
			var out struct {
				OK                bool
				Error, User, Team string
			}
			if err := c.get(ctx, "https://slack.com/api/auth.test", nil, &out); err != nil {
				return "", err
			}
			if !out.OK {
				return "", &Error{Service: "Slack", Status: 401, Detail: out.Error}
			}
			return out.User + " in " + out.Team, nil
		}},
	{ID: "hubspot", Name: "HubSpot", Category: "Business", About: "Contacts, companies and deals",
		Fields:  []Field{token("Access token", "HUBSPOT_ACCESS_TOKEN")},
		Help:    "https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/account-service-keys",
		Steps:   []string{"In HubSpot open Development, then Keys, then Service keys, and create a service key.", "Give it read access to contacts, companies and deals (crm.objects.contacts.read, crm.objects.companies.read, crm.objects.deals.read), and copy the key. The token of a private app that you have already works too."},
		Hosts:   []string{"api.hubapi.com"},
		Guide:   "HubSpot API https://api.hubapi.com (search: POST /crm/v3/objects/{type}/search)",
		Reads:   []string{"/crm/v3/objects/*/search", "/crm/v4/associations/*/*/batch/read"},
		Sources: []Source{{ID: "records", Name: "Contacts, companies and deals", Records: []string{"parties", "deals"}, Since: true, List: listHubSpot}},
		Undo:    hubspotChanges,
		Whoami:  whoami("https://api.hubapi.com/account-info/v3/details", "uiDomain")},
	{ID: "monday", Name: "Monday", Category: "Tasks and projects", About: "Boards and items", MCP: "https://mcp.monday.com/mcp",
		Fields:  []Field{token("API token", "MONDAY_API_TOKEN")},
		Help:    "https://support.monday.com/hc/en-us/articles/360005144659",
		Steps:   []string{"Copy your personal API token from the developer center."},
		Hosts:   []string{"api.monday.com"},
		Sign:    signHeader("Authorization"),
		GraphQL: "/v2",
		Guide:   "Monday GraphQL: POST {query, variables} to https://api.monday.com/v2",
		Undo:    mondayChanges,
		Whoami:  whoamiGraphQL("https://api.monday.com/v2", "{me{email name}}", "me.email", "me.name")},
	{ID: "sentry", Name: "Sentry", Category: "Code", About: "Errors and issues", MCP: "https://mcp.sentry.dev/mcp",
		Fields: []Field{token("User auth token", "SENTRY_AUTH_TOKEN")},
		Help:   "https://sentry.io/settings/account/api/auth-tokens/",
		Steps:  []string{"Create a personal token with read access to organizations, projects, issues and events."},
		Hosts:  []string{"sentry.io", "us.sentry.io", "de.sentry.io"},
		Guide:  "Sentry API https://sentry.io/api/0",
		Undo:   sentryChanges,
		Whoami: whoami("https://sentry.io/api/0/organizations/", "name", "slug")},
	{ID: "stripe", Name: "Stripe", Category: "Business", About: "Payments and customers", MCP: "https://mcp.stripe.com",
		Fields: []Field{token("Key", "STRIPE_API_KEY")},
		Help:   "https://dashboard.stripe.com/apikeys",
		Steps:  []string{"Choose Create secret key, then custom permissions. Give Read to Customers, Products, Invoices, Credit notes, Balance, Balance transaction sources and Events, or to what Kami should see. Do not choose full access.", "Copy the key. It begins with rk_."},
		Hosts:  []string{"api.stripe.com"},
		Guide:  "Stripe API https://api.stripe.com/v1 (POST bodies are form-encoded)",
		Sources: []Source{
			{ID: "customers", Name: "Customers and products", Records: []string{"parties", "items"}, Since: true, List: listStripeCustomers},
			{ID: "invoices", Name: "Invoices", Records: []string{"papers"}, Since: true, List: listStripeInvoices},
			{ID: "balance", Name: "Payments and payouts", Records: []string{"accounts", "movements"}, Since: true, List: listStripeBalance},
		},
		Whoami: func(ctx context.Context, c *Client) (string, error) {
			// A restricted key may lack any one permission, but a wrong key is
			// always refused with 401.
			var out any
			err := c.get(ctx, "https://api.stripe.com/v1/balance", nil, &out)
			if refused, ok := err.(*Error); ok && refused.Status == 403 {
				err = nil
			}
			return "Stripe", err
		}},
	{ID: "intercom", Name: "Intercom", Category: "Business", About: "Conversations and contacts", MCP: "https://mcp.intercom.com/mcp",
		Fields: []Field{token("Access token", "INTERCOM_ACCESS_TOKEN")},
		Help:   "https://app.intercom.com/a/apps/_/developer-hub",
		Steps:  []string{"Create an app in the developer hub and copy its access token."},
		Hosts:  []string{"api.intercom.io", "api.eu.intercom.io", "api.au.intercom.io"},
		Guide:  "Intercom API https://api.intercom.io",
		Reads:  []string{"/conversations/search", "/contacts/search"},
		Undo:   intercomChanges,
		Whoami: whoami("https://api.intercom.io/me", "email", "name")},
	{ID: "figma", Name: "Figma", Category: "Notes and documents", About: "Design files and comments",
		Fields: []Field{token("Personal access token", "FIGMA_TOKEN")},
		Help:   "https://www.figma.com/settings",
		Steps:  []string{"Generate a personal access token under Security with read access to files and comments."},
		Hosts:  []string{"api.figma.com"},
		Sign:   signHeader("X-Figma-Token"),
		Guide:  "Figma API https://api.figma.com/v1",
		Whoami: whoami("https://api.figma.com/v1/me", "email", "handle")},
	{ID: "calendly", Name: "Calendly", Category: "Mail, calendar and files", About: "Event types and bookings",
		Fields: []Field{token("Personal access token", "CALENDLY_API_TOKEN")},
		Help:   "https://calendly.com/integrations/api_webhooks",
		Steps:  []string{"Generate a personal access token on the API page."},
		Hosts:  []string{"api.calendly.com"},
		Guide:  "Calendly API https://api.calendly.com",
		Whoami: whoami("https://api.calendly.com/users/me", "resource.email", "resource.name")},
}

var changes = regexp.MustCompile(`(?i)\b(mutation|subscription)\b`)

// target returns where a request goes, with all of its parameters. It fails when
// the method may not be what it seems.
func (in Request) target() (*url.URL, url.Values, bool) {
	u, err := url.Parse(in.URL)
	if err != nil {
		return nil, nil, false
	}
	query := u.Query()
	for key := range in.Query {
		query[key] = in.Query[key]
	}
	for key := range query {
		// Some services let a parameter replace the method.
		if name := strings.ToLower(key); name == "$httpmethod" || name == "_method" {
			return nil, nil, false
		}
	}
	return u, query, true
}

// ReadsOnly reports whether a request only looks something up. When that is not
// certain the answer is no.
func (s Service) ReadsOnly(in Request) bool {
	u, query, ok := in.target()
	if !ok || s.methodParameter != "" && query.Has(s.methodParameter) {
		return false
	}
	matches := func(patterns []string) bool {
		return slices.ContainsFunc(patterns, func(pattern string) bool {
			ok, _ := path.Match(pattern, u.Path)
			return ok
		})
	}
	switch in.Method {
	case "GET", "HEAD":
		return s.SafeGets == nil || matches(s.SafeGets)
	case "POST":
		if s.GraphQL != "" && u.Path == s.GraphQL {
			text, certain := graphQLText(in.Body)
			return certain && len(query) == 0 && !changes.MatchString(text)
		}
		return matches(s.Reads) || slices.ContainsFunc(s.readsIf, func(r ReadsIf) bool { return r.matches(u.Path, in.Body) })
	}
	return false
}

// graphQLText returns the query of a request, unless another reader of the same
// JSON could find a different one: a repeated key, or one in another case.
func graphQLText(body []byte) (string, bool) {
	if !json.Valid(body) {
		return "", false
	}
	text, found := "", false
	d := json.NewDecoder(bytes.NewReader(body))
	if start, err := d.Token(); err != nil || start != json.Delim('{') {
		return "", false
	}
	for d.More() {
		key, err := d.Token()
		name, _ := key.(string)
		var value json.RawMessage
		if err != nil || d.Decode(&value) != nil {
			return "", false
		}
		if !strings.EqualFold(name, "query") {
			continue
		}
		if found || name != "query" || json.Unmarshal(value, &text) != nil {
			return "", false
		}
		found = true
	}
	return text, text != ""
}
