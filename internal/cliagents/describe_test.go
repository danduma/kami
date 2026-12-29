package cliagents

import (
	"strings"
	"testing"
	"time"
)

func TestDescribeAgentsNamesWhoCanWorkAndKeepsStill(t *testing.T) {
	work := but(ready(Codex, "work", window("5h", 20, 1)), func(s *AccountStatus) { s.Account.Note = "for\nbig changes." })
	full := ready(Claude, "home", window("5h", 100, 2))
	out := but(ready(Agy, "out"), func(s *AccountStatus) { s.SignedIn = false })
	off := but(ready(Codex, "off"), func(s *AccountStatus) { s.Account.Enabled = false })
	shared := but(ready(Codex, "shared"), func(s *AccountStatus) { s.Account.ForChannels = true })
	all := []AccountStatus{work, full, out, off, shared}

	const want = "Agents you can use\n\n" +
		"- Codex \"WORK\", account work: for big changes. Models: gpt-6.1-sol, gpt-6.1-astra. Capacity: spare.\n" +
		"- Claude Code \"HOME\", account home. Models: default (now claude-opus-5-6), opus (now claude-opus-5-6), sonnet (now claude-sonnet-5-6). It is used up until 2026-12-25 14:00 UTC.\n"
	if text := DescribeAgents(all, false, pickTime); text != want {
		t.Fatalf("got\n%s\nwant\n%s", text, want)
	}
	all[0].Quota.Windows[0].UsedPercent = 22
	if text := DescribeAgents(all, false, pickTime.Add(time.Minute)); text != want {
		t.Fatalf("a percent of a quota changed the instructions:\n%s", text)
	}
	all[0].Quota.Windows[0].UsedPercent = 60
	if text := DescribeAgents(all, false, pickTime); !strings.Contains(text, "account work: for big changes. Models: gpt-6.1-sol, gpt-6.1-astra. Capacity: tight until 2026-12-25 13:00 UTC.\n") {
		t.Fatalf("a chat does not hear that an account runs out:\n%s", text)
	}
	if text := DescribeAgents(all, true, pickTime); text != "Agents you can use\n\n- Codex \"SHARED\", account shared. Models: gpt-6.1-sol, gpt-6.1-astra.\n" {
		t.Fatalf("a channel was told of %q", text)
	}
	if text := DescribeAgents(all[2:4], false, pickTime); text != "" {
		t.Fatalf("accounts that cannot work were listed: %q", text)
	}
}
