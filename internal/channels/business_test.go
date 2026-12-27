package channels

import (
	"strings"
	"testing"

	"kami/enginebridge"
)

func TestABusinessGroupUsesTheNotesAndTheOwnerIsTold(t *testing.T) {
	business := false
	f := newFixture(t)
	f.service.Close()
	f.options.Business = func() bool { return business }
	f.start()
	f.pair()
	f.chat.write(t, Incoming{Chat: Chat{ID: "-6", Name: "Friends"}, From: bob, Joined: true})
	if q := f.expect("1", `I was added to "Friends"`); strings.Contains(q.Text, "about the business") || f.channel("-6").Grants.Memory {
		t.Fatal("a personal account opened its memory:", q.Text)
	}
	business = true
	f.chat.write(t, Incoming{Chat: team, From: bob, Joined: true})
	if q := f.expect("1", `I was added to "Support"`); !strings.Contains(q.Text, "except your private notes. Is anyone in this group from outside?") {
		t.Fatal(q.Text)
	}
	if !f.channel("-5").Grants.Memory || f.channel("-6").Grants.Memory {
		t.Fatal("only new groups begin with the notes")
	}

	// Anyone can write to the bot. Those of a group with the notes are of the team.
	guests := true
	if _, err := f.service.UpdateConnection(t.Context(), f.id, ConnectionInput{Guests: &guests}); err != nil {
		t.Fatal(err)
	}
	instructions := "Help the team."
	if _, err := f.service.UpdateChannel(f.channel("-5").ID, ChannelInput{Instructions: &instructions}); err != nil {
		t.Fatal(err)
	}
	f.chat.write(t, Incoming{ID: "1", Chat: team, From: bob, Text: "@kami hi", ToMe: true})
	f.expect("-5", "@kami hi")
	f.idle("-5")
	if told := f.agent.told(); !strings.Contains(told[len(told)-1], "your notes about the business") {
		t.Error(told[len(told)-1])
	}
	stranger := Person{ID: "77", Name: "Eve"}
	f.chat.write(t, Incoming{ID: "2", Chat: Chat{ID: bob.ID, Private: true}, From: bob, Text: "hello"})
	f.expect(bob.ID, "hello")
	f.chat.write(t, Incoming{ID: "3", Chat: Chat{ID: "77", Private: true}, From: stranger, Text: "hello"})
	f.expect("77", "hello")
	if !f.channel(bob.ID).Grants.Memory || f.channel("77").Grants.Memory {
		t.Error("the team and strangers were not told apart")
	}

	// The agent can give the notes up and never take them.
	run := func(args string) error {
		_, err := ownerTool{service: f.service}.Execute(t.Context(), []byte(args))
		return err
	}
	id := f.channel("-5").ID
	if err := run(`{"action":"configure","channel":"` + id + `","memory":false}`); err != nil || f.channel("-5").Grants.Memory || !f.channel("-5").reset {
		t.Error(err, f.channel("-5"))
	}
	if err := run(`{"action":"configure","channel":"` + id + `","memory":true}`); err == nil || f.channel("-5").Grants.Memory {
		t.Error("the agent opened the notes to a group")
	}
}

func TestANoteFromAGroupKnowsWhoSaidIt(t *testing.T) {
	f := newFixture(t)
	ch := f.activate()
	var asked string
	f.agent.mu.Lock()
	f.agent.answer = func(ch Channel, _ string, _ enginebridge.Input) string {
		asked = f.service.Asking(ch.ID)
		return "noted"
	}
	f.agent.mu.Unlock()
	f.chat.write(t, Incoming{ID: "1", Chat: team, From: bob, Text: "@kami the fair is in May", ToMe: true})
	f.expect("-5", "noted")
	f.idle("-5")
	if asked != "Bob (telegram 2)" || f.service.Asking(ch.ID) != "" {
		t.Errorf("%q, and afterwards %q", asked, f.service.Asking(ch.ID))
	}
	f.chat.write(t, Incoming{ID: "2", Chat: team, From: ada, Text: "@kami in June", ToMe: true})
	f.eventually("the answer", func() bool { return f.count("-5") == 2 })
	f.idle("-5")
	if asked != "" {
		t.Errorf("the owner's own word was given to %q", asked)
	}
}
