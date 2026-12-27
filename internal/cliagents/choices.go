package cliagents

import (
	"strings"
	"time"

	"kami/internal/cliagents/driver"
)

// Support says whether something works: "yes", "no" or "unknown". Unknown stays unknown;
// Kami does not guess.
type Support string

const (
	Supported   Support = "yes"
	Unsupported Support = "no"
	Unknown     Support = "unknown"
)

// Capabilities separate what the driver can carry from what the model understands. A
// model can read images only if both say yes.
type Capabilities struct {
	// Transport is what Kami can give the CLI and get back.
	Transport Features `json:"transport"`
	// Model is what the chosen model understands, where the CLI or vendor says so.
	Model Features `json:"model"`
}

type Features struct {
	Images      Support `json:"images"`
	Files       Support `json:"files"`
	Tools       Support `json:"tools"`       // Kami's tools over MCP
	Interaction Support `json:"interaction"` // questions in the middle of a turn
	Resume      Support `json:"resume"`
	Effort      Support `json:"effort"`
}

// transport is checked against the drivers: every one sends images and files with a
// message, takes Kami's tools over MCP and resumes its own conversation. None asks a
// question through the bridge; Kami's question tool does that instead.
func transport(cli CLI) Features {
	f := Features{Images: Supported, Files: Supported, Tools: Supported, Interaction: Unsupported, Resume: Supported, Effort: Supported}
	if cli == Agy {
		f.Effort = Unknown // ACP offers a thought level only for some models
	}
	return f
}

// Vendor is who receives the chat's context when this account works.
func Vendor(account Account) string {
	switch account.CLI {
	case Claude:
		return "anthropic"
	case Codex:
		return "openai"
	case Agy:
		return "google"
	}
	return "opencode"
}

// Choice is one account with what clients and agents need to choose it. It holds no
// credentials.
type Choice struct {
	Account  string `json:"account"`
	CLI      CLI    `json:"cli"`
	Name     string `json:"name"`
	Label    string `json:"label"`
	Note     string `json:"note,omitempty"`
	Vendor   string `json:"vendor"`
	Enabled  bool   `json:"enabled"`
	SignedIn bool   `json:"signedIn"`
	// Billing is "subscription", "api" or "unknown". API keys can incur charges.
	Billing string `json:"billing"`
	Plan    string `json:"plan,omitempty"`
	Charges bool   `json:"charges"`
	// Health is "ready", "used_up", "signed_out", "turned_off", "not_installed" or
	// "model_unavailable".
	Health       string          `json:"health"`
	Why          string          `json:"why,omitempty"`
	ResetsAt     time.Time       `json:"resetsAt,omitzero"`
	Quota        []driver.Window `json:"quota,omitempty"`
	QuotaKnown   bool            `json:"quotaKnown"`
	ObservedAt   time.Time       `json:"observedAt,omitzero"`
	Version      string          `json:"version,omitempty"`
	Models       []driver.Model  `json:"models,omitempty"`
	Capabilities Capabilities    `json:"capabilities"`
	// Busy is how many runs this account has now; it is a hint of capacity.
	Busy int `json:"busy,omitempty"`
}

// Choices describes every account that the request leaves, in the owner's order, with
// the reason each one can or cannot work now. It asks no CLI; Pick does that at dispatch.
func Choices(all []AccountStatus, installed map[CLI]Installed, channel bool, now time.Time) []Choice {
	request := Request{Channel: channel}
	out := []Choice{}
	for _, status := range all {
		account := status.Account
		if !request.fits(account) {
			continue
		}
		c := Choice{Account: account.ID, CLI: account.CLI, Name: account.Name, Label: label(account), Note: strings.Join(strings.Fields(account.Note), " "),
			Vendor: Vendor(account), Enabled: account.Enabled, SignedIn: status.SignedIn, Billing: "subscription", QuotaKnown: status.Quota.Known,
			Quota: status.Quota.Windows, ObservedAt: status.Quota.CheckedAt, Version: installed[account.CLI].Version, Models: status.Models,
			Capabilities: Capabilities{Transport: transport(account.CLI), Model: Features{Images: Unknown, Files: Supported, Tools: Supported, Interaction: Unsupported, Resume: Supported, Effort: Unknown}}}
		if account.Login != nil {
			c.Plan = account.Login.Plan
		}
		if status.Quota.Plan != "" {
			c.Plan = status.Quota.Plan
		}
		switch {
		case account.Source == KamiSettings:
			c.Billing, c.Charges = "api", true
		case account.CLI == OpenCode:
			c.Billing = "unknown" // a connected subscription or keys of the vendor
			c.Charges = !status.Quota.Known
		}
		c.Capabilities.Model.Images = modelImages(account.CLI, status.Models)
		if len(status.Models) > 0 {
			for _, m := range status.Models {
				if m.Default && len(m.Efforts) > 0 {
					c.Capabilities.Model.Effort = Supported
				}
			}
		}
		switch _, refused := request.judge(status, now); {
		case installed[account.CLI].Version == "" && account.Enabled && status.SignedIn:
			c.Health, c.Why = "not_installed", "is not installed yet"
		case refused == nil:
			c.Health = "ready"
		default:
			c.Why, c.ResetsAt = refused.why, refused.until
			switch refused.code {
			case driver.QuotaUsedUp:
				c.Health = "used_up"
			case driver.SignInNeeded:
				c.Health = "signed_out"
			case driver.ModelUnavailable:
				c.Health = "model_unavailable"
			default:
				c.Health = "turned_off"
			}
		}
		out = append(out, c)
	}
	return out
}

// modelImages is what is known of the default models: the current Claude, GPT and Gemini
// models read images. OpenCode can route to any model, so it is unknown there.
func modelImages(cli CLI, models []driver.Model) Support {
	switch cli {
	case Claude, Codex, Agy:
		return Supported
	}
	for _, m := range models {
		if m.Default {
			name := strings.ToLower(m.ID + " " + m.Name)
			for _, known := range []string{"claude", "gpt-", "gemini"} {
				if strings.Contains(name, known) {
					return Supported
				}
			}
		}
	}
	return Unknown
}

// LowQuota is the remaining share under which Kami warns the owner.
const LowQuota = 10.0

// Remaining returns the smallest share left of any window that counts for the account's
// default model, and that window. ok is false if nothing is measured.
func Remaining(status AccountStatus) (left float64, w driver.Window, ok bool) {
	left = 100
	for _, window := range status.Quota.Windows {
		if window.Partial {
			continue
		}
		if 100-window.UsedPercent < left || !ok {
			left, w, ok = 100-window.UsedPercent, window, true
		}
	}
	return max(left, 0), w, ok
}
