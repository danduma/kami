package cliagents

import (
	"fmt"
	"strings"
	"time"

	"kami/internal/cliagents/driver"
)

// describedModels is how many models of an account a chat is told of without asking.
const describedModels = 6

// DescribeAgents lists the accounts that can take work, for the instructions of a chat. It
// changes only when an account or its use does, not with each percent of a quota, so that
// the model's provider can keep the instructions in its cache.
func DescribeAgents(all []AccountStatus, channel bool, now time.Time) string {
	var out strings.Builder
	request := Request{Channel: channel}
	for _, status := range all {
		account := status.Account
		if !request.fits(account) || !account.Enabled || !status.SignedIn {
			continue
		}
		fmt.Fprintf(&out, "- %s, account %s", label(account), account.ID)
		if note := strings.Join(strings.Fields(account.Note), " "); note != "" {
			out.WriteString(": " + strings.TrimSuffix(note, "."))
		}
		out.WriteString(".")
		var models []string
		for _, model := range status.Models {
			if len(models) == describedModels {
				models = append(models, "… (agents_status lists all)")
				break
			}
			name := model.ID
			if model.Resolved != "" && model.Resolved != model.ID {
				// Without it, "opus" reads as if the newest version were missing.
				name += " (now " + model.Resolved + ")"
			}
			models = append(models, name)
		}
		if len(models) > 0 {
			out.WriteString(" Models: " + strings.Join(models, ", ") + ".")
		}
		if _, refused := request.judge(status, now); refused != nil && refused.code == driver.QuotaUsedUp {
			// Its reason begins with "is".
			out.WriteString(" It " + refused.why + ".")
		}
		out.WriteString("\n")
	}
	if out.Len() == 0 {
		return ""
	}
	return "Agents you can use\n\n" + out.String()
}
