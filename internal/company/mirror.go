package company

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"
	"time"

	"kami/internal/shared"
)

// The copy of what other programs hold. A plugin says with each item what it is as a record, and
// the connected account keeps those records. Here they come into the company.
//
// Where an area lives outside, its records are the program's: Kami shows them and may add fields
// of its own, but does not change what came from there. The customers and products that such
// records name come along. If those live in Kami, a customer who is there already is only
// completed, and stays the owner's.

// Outside is one record of another program.
type Outside struct {
	ID         string // Its number there.
	Collection string
	Title      string
	Link       string
	Value      map[string]json.RawMessage // Links name the number of the other record there.
	Changed    int64                      // A time in nanoseconds. Later changes have higher ones.
	Gone       bool
}

// Program is a connected account that gives records.
type Program struct {
	Connection string
	Name       string
	// Bank says that it is there for bank lines. Then nobody has to choose it.
	Bank bool
	// Problem says why it could not be read the last time.
	Problem string
}

// How the records of a collection come in.
const (
	theirs = "theirs" // The program is right.
	ours_  = "ours"   // They complete what Kami has.
	lines  = "lines"  // Bank lines, which are sorted here.
)

// mirrored is the order in which collections are read, so that a paper finds its customer.
var mirrored = []string{"parties", "items", "accounts", "papers", "deals", "cases", "campaigns", "work", "touches", "movements"}

// Mirrored are the collections whose records can come from another program.
func Mirrored() []string { return slices.Clone(mirrored) }

func Mirrors(collection string) bool { return slices.Contains(mirrored, collection) }

// otherwise fills in what a record needs and a program does not say.
var otherwise = map[string]map[string]string{
	"papers":    {"kind": `"invoice"`},
	"deals":     {"stage": `"new"`},
	"cases":     {"state": `"new"`},
	"campaigns": {"state": `"planned"`},
	"touches":   {"kind": `"note"`},
	"accounts":  {"kind": `"bank"`},
}

// copyState is the record of a program in the collection copies.
type copyState struct {
	Name    string            `json:"name"`
	At      string            `json:"at"`
	Marks   map[string]string `json:"marks"`
	How     map[string]string `json:"how"`
	Late    int               `json:"late,omitempty"` // Bank lines whose month is closed.
	Problem string            `json:"problem,omitempty"`
}

// comesIn notes how the collections come in from now on. One for which that changed is read from
// the beginning, if it is ever read again.
func (c *copyState) comesIn(how map[string]string) {
	for name := range c.How {
		if how[name] != c.How[name] {
			delete(c.Marks, name)
		}
	}
	c.How = how
}

// wanted says which collections of a program come in, and how.
func wanted(homes map[string]Home, feeds []Feed, p Program) map[string]string {
	how := map[string]string{}
	for _, area := range Areas {
		home, on := homes[area.ID]
		if !on || home.Home != "outside" || home.Connection != p.Connection {
			continue
		}
		for _, name := range area.Collections {
			how[name] = theirs
		}
		// Papers, deals and cases name customers and products.
		for _, name := range []string{"parties", "items"} {
			how[name] = cmp.Or(how[name], ours_)
		}
	}
	for _, name := range []string{"accounts", "movements"} {
		delete(how, name)
	}
	if money, on := homes["money"]; on && (money.Connection == p.Connection || p.Bank || slices.ContainsFunc(feeds, func(f Feed) bool { return f.Connection == p.Connection })) {
		how["accounts"], how["movements"] = lines, lines
	}
	return how
}

func homesIn(ctx context.Context, tx *shared.Tx) (map[string]Home, error) {
	records, err := tx.All(ctx, "areas", map[string]any{"state": "on"})
	if err != nil {
		return nil, err
	}
	homes := map[string]Home{}
	for _, r := range records {
		var home Home
		if err := r.Read(&home); err != nil {
			return nil, err
		}
		homes[r.ID] = home
	}
	return homes, nil
}

// Feed is a connected account whose bank lines come into Kami.
type Feed struct {
	Connection string `json:"connection"`
	Name       string `json:"name"`
}

func feedsOf(ctx context.Context, tx *shared.Tx) ([]Feed, error) {
	r, err := tx.Get(ctx, "areas", "money")
	if errors.Is(err, shared.ErrNotFound) {
		return nil, nil
	}
	var is struct{ Feeds []Feed }
	if err == nil {
		err = r.Read(&is)
	}
	return is.Feeds, err
}

// copyStep is how many records are saved at once. Between two steps others can write.
const copyStep = 200

// Mirror brings the records of a program in that changed since the last time. It returns which
// collections come in, and how. None come in from a program that nobody chose.
func (s *Service) Mirror(ctx context.Context, p Program) (map[string]string, error) {
	if s.Read == nil || !s.Exists() {
		return nil, nil
	}
	s.copying.Lock()
	defer s.copying.Unlock()
	d, err := s.Open(ctx)
	if err != nil {
		return nil, err
	}
	author := shared.Author{Kind: "plugin", Name: p.Name}
	how, err := s.mirror(ctx, d, author, p)
	if ctx.Err() != nil {
		return how, err
	}
	problem := p.Problem
	if err != nil {
		problem = err.Error()
	}
	return how, errors.Join(err, d.Update(ctx, author, func(tx *shared.Tx) error {
		var state copyState
		r, err := tx.Get(ctx, "copies", p.Connection)
		if errors.Is(err, shared.ErrNotFound) && (len(how) == 0 || problem == "") {
			return nil
		} else if err == nil {
			err = r.Read(&state)
		}
		if err != nil && !errors.Is(err, shared.ErrNotFound) || state.Problem == problem && (problem == "" || maps.Equal(state.How, how)) {
			return err
		}
		state.comesIn(how)
		_, err = tx.Put(ctx, "copies", p.Connection, map[string]any{"name": p.Name, "problem": orNil(problem), "how": state.How, "marks": state.Marks})
		return err
	}))
}

func (s *Service) mirror(ctx context.Context, d *shared.Database, author shared.Author, p Program) (map[string]string, error) {
	var how map[string]string
	var state copyState
	if err := d.Update(ctx, author, func(tx *shared.Tx) error {
		homes, err := homesIn(ctx, tx)
		if err != nil {
			return err
		}
		feeds, err := feedsOf(ctx, tx)
		if err != nil {
			return err
		}
		how = wanted(homes, feeds, p)
		r, err := tx.Get(ctx, "copies", p.Connection)
		if errors.Is(err, shared.ErrNotFound) {
			return nil
		}
		return cmp.Or(err, r.Read(&state))
	}); err != nil || len(how) == 0 {
		return how, err
	}
	state.Name = p.Name
	if state.Marks == nil {
		state.Marks = map[string]string{}
	}
	if state.How == nil {
		state.How = map[string]string{}
	}
	state.comesIn(how)
	c := &copier{Service: s, program: p, how: how, balances: map[string]balanceInput{}, places: map[string]map[string]string{}, alike: map[string]map[string]string{}, joined: map[string]string{}}
	for _, collection := range mirrored {
		if how[collection] == "" {
			continue
		}
		after, _ := strconv.ParseInt(state.Marks[collection], 10, 64)
		c.again = after > 0
		for {
			batch, err := s.Read(ctx, p.Connection, collection, after, copyStep)
			if err != nil {
				return how, err
			}
			if len(batch) == 0 {
				break
			}
			after = batch[len(batch)-1].Changed
			if err := d.Update(ctx, author, func(tx *shared.Tx) error {
				late, err := c.keep(ctx, tx, collection, batch)
				if err != nil {
					return err
				}
				state.Late += late
				state.Marks[collection], state.At = strconv.FormatInt(after, 10), s.now().UTC().Format(time.RFC3339)
				_, err = tx.Put(ctx, "copies", p.Connection, map[string]any{"name": state.Name, "at": state.At, "marks": state.Marks, "how": state.How, "late": state.Late})
				return err
			}); err != nil {
				return how, fmt.Errorf("%s of %s: %w", collection, p.Name, err)
			}
			if len(batch) < copyStep {
				break
			}
		}
	}
	if len(c.balances) == 0 {
		return how, nil
	}
	return how, d.Update(ctx, author, func(tx *shared.Tx) error {
		for _, account := range slices.Sorted(maps.Keys(c.balances)) {
			balance := c.balances[account]
			if _, err := s.importMovements(ctx, tx, importInput{Account: account, Source: p.Name, Balance: &balance}); err != nil {
				return fmt.Errorf("the balance of an account of %s: %w", p.Name, err)
			}
		}
		return nil
	})
}

// copier brings the records of one program in.
type copier struct {
	*Service
	program Program
	how     map[string]string
	again   bool // There was an earlier copy, so others may link to a record already.
	// places has the ids here by collection and number there, joined the customer that another
	// one was joined into, and alike the ids of the owner's own records by what makes them the same.
	places map[string]map[string]string
	joined map[string]string
	alike  map[string]map[string]string
	// balances are what the program says that an account has. They count once its lines are in.
	balances map[string]balanceInput
}

func (c *copier) keep(ctx context.Context, tx *shared.Tx, collection string, batch []Outside) (int, error) {
	if collection == "movements" {
		return c.keepLines(ctx, tx, batch)
	}
	for _, o := range batch {
		if err := c.keepOne(ctx, tx, o); err != nil {
			return 0, fmt.Errorf("%s: %w", cmp.Or(o.Title, o.ID), err)
		}
	}
	return 0, nil
}

// known loads where the records of a program are.
func (c *copier) known(ctx context.Context, tx *shared.Tx, collection string) (map[string]string, error) {
	if places := c.places[collection]; places != nil {
		return places, nil
	}
	places, err := tx.Origins(ctx, collection, c.program.Connection)
	if err != nil {
		return nil, err
	}
	c.places[collection] = places
	if collection == "parties" {
		records, err := tx.All(ctx, "parties", map[string]any{"joinedInto": map[string]any{"set": true}})
		if err != nil {
			return nil, err
		}
		for _, r := range records {
			var p Party
			if err := r.Read(&p); err != nil {
				return nil, err
			}
			c.joined[r.ID] = p.JoinedInto
		}
	}
	return places, nil
}

// place is the id of a record here. One that has not come yet will get this id.
func (c *copier) place(ctx context.Context, tx *shared.Tx, collection, number string) (string, error) {
	places, err := c.known(ctx, tx, collection)
	if err != nil {
		return "", err
	}
	id := places[number]
	if id == "" {
		return hashed(c.program.Connection, collection, number), nil
	}
	if collection == "parties" {
		id = cmp.Or(c.joined[id], id)
	}
	return id, nil
}

// link puts the ids of Kami where a record names others by their numbers there.
func (c *copier) link(ctx context.Context, tx *shared.Tx, fields []shared.Field, value map[string]json.RawMessage) error {
	for _, f := range fields {
		raw, there := value[f.Name]
		if !there || string(raw) == "null" {
			continue
		}
		switch f.Kind {
		case "link":
			var one string
			var many []string
			switch {
			case !f.Many && json.Unmarshal(raw, &one) == nil && one != "":
				id, err := c.place(ctx, tx, f.To, one)
				if err != nil {
					return err
				}
				value[f.Name], _ = json.Marshal(id)
			case f.Many && json.Unmarshal(raw, &many) == nil:
				for i := range many {
					id, err := c.place(ctx, tx, f.To, many[i])
					if err != nil {
						return err
					}
					many[i] = id
				}
				value[f.Name], _ = json.Marshal(many)
			}
		case "group":
			var one map[string]json.RawMessage
			var many []map[string]json.RawMessage
			switch {
			case len(f.Fields) == 0:
			case !f.Many && json.Unmarshal(raw, &one) == nil && one != nil:
				if err := c.link(ctx, tx, f.Fields, one); err != nil {
					return err
				}
				value[f.Name], _ = json.Marshal(one)
			case f.Many && json.Unmarshal(raw, &many) == nil:
				for i := range many {
					if err := c.link(ctx, tx, f.Fields, many[i]); err != nil {
						return err
					}
				}
				value[f.Name], _ = json.Marshal(many)
			}
		}
	}
	return nil
}

func (c *copier) keepOne(ctx context.Context, tx *shared.Tx, o Outside) error {
	definition, there := tx.Definition(o.Collection)
	if !there {
		return fmt.Errorf("there is no collection %q", o.Collection)
	}
	places, err := c.known(ctx, tx, o.Collection)
	if err != nil {
		return err
	}
	id := places[o.ID]
	if o.Gone {
		return c.gone(ctx, tx, o, id)
	}
	value := maps.Clone(o.Value)
	if err := c.link(ctx, tx, definition.Fields, value); err != nil {
		return err
	}
	fits, rest := definition.Fit(value)
	c.complete(definition, o, fits)
	if id == "" {
		if id, err = c.same(ctx, tx, o.Collection, fits); err != nil {
			return err
		}
		guess := hashed(c.program.Connection, o.Collection, o.ID)
		id = cmp.Or(id, guess)
		if c.again { // Something may have named it before it came.
			if err := relink(ctx, tx, o.Collection, guess, id, fits["name"]); err != nil {
				return err
			}
		}
		places[o.ID] = id
	}
	now := map[string]json.RawMessage{}
	if r, err := tx.Get(ctx, o.Collection, id); err == nil {
		if err := r.Read(&now); err != nil {
			return err
		}
	} else if !errors.Is(err, shared.ErrNotFound) {
		return err
	}
	if o.Collection == "accounts" {
		var is Account
		raw, _ := json.Marshal(fits)
		if err := json.Unmarshal(raw, &is); err != nil {
			return err
		}
		if is.Balance != nil && is.BalanceOn != "" {
			c.balances[id] = balanceInput{is.BalanceOn, is.Balance.Amount}
		}
		delete(fits, "balance")
		delete(fits, "balanceOn")
		fits["connection"], _ = json.Marshal(c.program.Connection)
	}
	if o.Collection == "papers" {
		if err := settle(ctx, tx, fits, now); err != nil {
			return err
		}
	}
	if len(rest) > 0 { // Nothing is lost. The owner can make fields of it.
		extra := map[string]json.RawMessage{}
		for name := range rest {
			extra[name] = o.Value[name]
		}
		fits["extra"], _ = json.Marshal(extra)
	}
	if c.how[o.Collection] == theirs {
		c.lead(o, fits, now)
	} else {
		c.follow(o, fits, now)
	}
	_, err = tx.Put(ctx, o.Collection, id, fits)
	return err
}

// complete fills in what every record needs.
func (c *copier) complete(definition shared.Definition, o Outside, fits map[string]json.RawMessage) {
	for _, f := range definition.Fields {
		if !f.Needed || fits[f.Name] != nil {
			continue
		}
		if with := otherwise[o.Collection][f.Name]; with != "" {
			fits[f.Name] = json.RawMessage(with)
		} else if f.Kind == "text" {
			fits[f.Name], _ = json.Marshal(cmp.Or(o.Title, o.ID))
		} else if f.Kind == "time" {
			fits[f.Name], _ = json.Marshal(time.Unix(0, o.Changed).UTC().Format(time.RFC3339))
		}
	}
}

// lead writes what the program says over what is here, and keeps what only Kami has.
func (c *copier) lead(o Outside, fits, now map[string]json.RawMessage) {
	var before struct {
		Fields []string `json:"fields"`
	}
	_ = json.Unmarshal(now["from"], &before)
	names := slices.DeleteFunc(slices.Sorted(maps.Keys(fits)), func(name string) bool { return name == "extra" })
	for _, name := range before.Fields {
		if _, there := fits[name]; !there {
			fits[name] = json.RawMessage("null") // It is empty there now.
		}
	}
	if o.Collection == "parties" && fits["archived"] == nil {
		fits["archived"] = json.RawMessage("null")
		if now["joinedInto"] != nil {
			delete(fits, "archived")
		}
	}
	from := map[string]any{"connection": c.program.Connection, "id": o.ID, "read": time.Unix(0, o.Changed).In(c.now().Location()).Format(time.DateOnly), "fields": names}
	if o.Link != "" {
		from["link"] = o.Link
	}
	fits["from"], _ = json.Marshal(from)
}

// follow only fills in what is empty here. The record stays the owner's.
func (c *copier) follow(o Outside, fits, now map[string]json.RawMessage) {
	for name, v := range fits {
		is, there := now[name]
		if !there {
			continue
		}
		var one, two []string
		if name == "extra" || json.Unmarshal(is, &one) != nil || json.Unmarshal(v, &two) != nil {
			if name != "extra" {
				delete(fits, name)
			}
			continue
		}
		for _, text := range two {
			if !slices.ContainsFunc(one, func(has string) bool {
				return strings.EqualFold(has, text) || name == "phone" && short(has) == short(text)
			}) {
				one = append(one, text)
			}
		}
		fits[name], _ = json.Marshal(one)
	}
	type number struct {
		Connection string `json:"connection"`
		ID         string `json:"id"`
	}
	var known []number
	_ = json.Unmarshal(now["known"], &known)
	if me := (number{c.program.Connection, o.ID}); !slices.Contains(known, me) {
		known = append(known, me)
	}
	fits["known"], _ = json.Marshal(known)
}

// gone takes a record away that the program no longer has. What others may still name stays, and
// says what became of it.
func (c *copier) gone(ctx context.Context, tx *shared.Tx, o Outside, id string) error {
	if id == "" || c.how[o.Collection] != theirs {
		return nil
	}
	r, err := tx.Get(ctx, o.Collection, id)
	if errors.Is(err, shared.ErrNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	var is struct{ Issued string }
	if err := r.Read(&is); err != nil {
		return err
	}
	switch {
	case o.Collection == "parties" || o.Collection == "items":
		_, err = tx.Put(ctx, o.Collection, id, map[string]any{"archived": true})
	case o.Collection == "papers" && is.Issued != "":
		_, err = tx.Put(ctx, o.Collection, id, map[string]any{"state": "cancelled", "open": nil})
	default:
		err = tx.Delete(ctx, o.Collection, id)
	}
	return err
}

// keysOf are what makes two records the same, the surest first.
func keysOf(collection string, value map[string]json.RawMessage) []string {
	text := func(name string) string {
		var v string
		_ = json.Unmarshal(value[name], &v)
		return plain(v)
	}
	var keys []string
	add := func(kind string, parts ...string) {
		if !slices.Contains(parts, "") {
			keys = append(keys, kind+"\x00"+strings.Join(parts, "\x00"))
		}
	}
	switch collection {
	case "parties":
		var mails []string
		_ = json.Unmarshal(value["email"], &mails)
		for _, mail := range mails {
			add("mail", plain(mail))
		}
		add("tax", strings.ReplaceAll(text("taxId"), " ", ""))
		if len(mails) == 0 {
			add("name", plain(firmForms.ReplaceAllString(text("name"), "")))
		}
	case "items":
		add("number", text("number"))
		if len(keys) == 0 {
			add("name", text("name"))
		}
	case "papers":
		var gross Amount
		_ = json.Unmarshal(value["gross"], &gross)
		add("number", text("kind"), text("number"), gross.String())
	case "accounts":
		add("iban", normal(text("iban")))
	case "campaigns":
		add("name", text("name"), text("starts"))
	case "deals":
		add("title", text("title"), text("party"))
	}
	return keys
}

// same finds the owner's own record that is this one, or "".
func (c *copier) same(ctx context.Context, tx *shared.Tx, collection string, value map[string]json.RawMessage) (string, error) {
	alike := c.alike[collection]
	if alike == nil {
		alike = map[string]string{}
		records, err := tx.All(ctx, collection, nil)
		if err != nil {
			return "", err
		}
		for _, r := range records {
			var is map[string]json.RawMessage
			if err := r.Read(&is); err != nil {
				return "", err
			}
			var from Origin
			_ = json.Unmarshal(is["from"], &from)
			if from.Connection != "" && from.Left == "" || is["joinedInto"] != nil {
				continue
			}
			for _, key := range keysOf(collection, is) {
				if alike[key] == "" {
					alike[key] = r.ID
				}
			}
		}
		c.alike[collection] = alike
	}
	keys := keysOf(collection, value)
	for _, key := range keys {
		id := alike[key]
		if id == "" {
			continue
		}
		if c.how[collection] == theirs { // Two records there stay two here.
			maps.DeleteFunc(alike, func(_, other string) bool { return other == id })
		}
		return id, nil
	}
	return "", nil
}

// relink leads what named a record by the id that it was going to have to the one that it has.
func relink(ctx context.Context, tx *shared.Tx, collection, from, to string, name json.RawMessage) error {
	for other, fields := range links(tx.Database, collection) {
		for _, field := range fields {
			records, err := tx.All(ctx, other, map[string]any{field: from})
			if err != nil {
				return err
			}
			for _, r := range records {
				set := map[string]any{field: to}
				if other == "papers" && collection == "parties" {
					set["partyName"] = name
				}
				if _, err := tx.Put(ctx, other, r.ID, set); err != nil {
					return err
				}
			}
		}
	}
	return nil
}

// settle adds up what a program left out of a paper: how much is open, and what state that is.
func settle(ctx context.Context, tx *shared.Tx, value, now map[string]json.RawMessage) error {
	var p, before Paper
	whole, _ := json.Marshal(value)
	kept, _ := json.Marshal(now)
	if err := cmp.Or(json.Unmarshal(whole, &p), json.Unmarshal(kept, &before)); err != nil {
		return err
	}
	set := func(name string, v any) { value[name], _ = json.Marshal(v) }
	if p.PartyName == "" && p.Party != "" {
		if who, err := party(ctx, tx, p.Party); err == nil {
			set("partyName", who.Name)
		}
	}
	if p.Gross == nil {
		return nil
	}
	p.Currency = cmp.Or(p.Currency, p.Gross.Currency)
	set("currency", p.Currency)
	if p.Net == nil {
		set("net", p.money(p.cents(p.Gross)-p.cents(p.Tax)))
	}
	if p.State == "draft" || p.State == "cancelled" || !slices.Contains([]string{"invoice", "bill", "credit", "receipt"}, p.Kind) {
		return nil
	}
	if p.Paid == nil && p.Open != nil {
		p.Paid = p.money(p.cents(p.Gross) - p.cents(p.Open) - p.cents(p.Credited))
	}
	paid, matched := p.cents(p.Paid), int64(0)
	payments := []Payment{}
	for _, payment := range before.Payments { // Bank lines that Kami found for it.
		if payment.Movement != "" {
			matched += payment.Amount.Amount
			payments = append(payments, payment)
		}
	}
	if abs(paid) > abs(matched) {
		if len(payments) == 0 && len(p.Payments) > 0 {
			payments = p.Payments
		} else {
			payments = append(payments, Payment{On: cmp.Or(p.PaidOn, p.Issued), Amount: *p.money(paid - matched)})
		}
	} else {
		paid = matched
	}
	open := p.cents(p.Gross) - p.cents(p.Credited) - paid
	set("paid", p.money(paid))
	set("open", p.money(open))
	if len(payments) > 0 && p.Issued != "" {
		set("payments", payments)
	}
	state := "open"
	switch {
	case open == 0:
		state = "paid"
	case paid != 0:
		state = "part"
	}
	set("state", state)
	return nil
}

// keepLines brings bank lines in as from a statement, and then what each account has.
func (c *copier) keepLines(ctx context.Context, tx *shared.Tx, batch []Outside) (int, error) {
	type line struct {
		Account   string `json:"account"`
		Day       string `json:"day"`
		Amount    Amount `json:"amount"`
		Name      string `json:"name"`
		Text      string `json:"text"`
		IBAN      string `json:"iban"`
		Reference string `json:"reference"`
		Category  string `json:"category"` // Its name there, where somebody sorted it already.
	}
	late, inputs, sorted := 0, map[string]*importInput{}, map[string]string{}
	for _, o := range batch {
		if o.Gone {
			continue // The window that a bank shows moves on. What happened stays.
		}
		var is line
		raw, _ := json.Marshal(o.Value)
		if err := json.Unmarshal(raw, &is); err != nil {
			return 0, fmt.Errorf("%s: %w", cmp.Or(o.Title, o.ID), err)
		}
		account, err := c.place(ctx, tx, "accounts", is.Account)
		if err != nil {
			return 0, err
		}
		if inputs[account] == nil {
			inputs[account] = &importInput{Account: account, Source: c.program.Name}
		}
		inputs[account].Lines = append(inputs[account].Lines, bankLine{Day: is.Day, Amount: is.Amount.Amount, Name: is.Name, Text: is.Text, IBAN: is.IBAN, Reference: is.Reference, BankID: o.ID})
		if is.Category != "" {
			sorted[account+"\x00"+o.ID] = is.Category
		}
	}
	for _, account := range slices.Sorted(maps.Keys(inputs)) {
		in := *inputs[account]
		slices.SortStableFunc(in.Lines, func(a, b bankLine) int { return cmp.Compare(a.Day, b.Day) })
		out, err := c.importMovements(ctx, tx, in)
		if err != nil {
			return 0, err
		}
		if n, ok := out.(map[string]any)["inClosedMonths"].(int); ok {
			late += n
		}
		for _, l := range in.Lines {
			if name := sorted[account+"\x00"+l.BankID]; name != "" {
				if err := c.sortedThere(ctx, tx, account, l, name); err != nil {
					return 0, err
				}
			}
		}
	}
	return late, nil
}

// sortedThere takes over what somebody already said in the other program, unless the owner
// answered here.
func (c *copier) sortedThere(ctx context.Context, tx *shared.Tx, account string, l bankLine, name string) error {
	records, err := tx.All(ctx, "movements", map[string]any{"account": account, "bankId": l.BankID})
	if err != nil || len(records) != 1 {
		return err
	}
	m, err := movement(ctx, tx, records[0].ID)
	if err != nil || m.State != "question" {
		return err
	}
	all, err := tx.All(ctx, "categories", nil)
	if err != nil {
		return err
	}
	id := ""
	for _, r := range all {
		var is struct{ Name string }
		if err := r.Read(&is); err != nil {
			return err
		}
		if plain(is.Name) == plain(name) {
			id = r.ID
		}
	}
	if id == "" {
		kind := "cost"
		if l.Amount > 0 {
			kind = "income"
		}
		id = hashed(c.program.Connection, "categories", plain(name))
		if _, err := tx.Put(ctx, "categories", id, map[string]any{"name": name, "kind": kind}); err != nil {
			return err
		}
	}
	m.Category, m.State, m.By, m.Question, m.Suggestion = id, "clear", "kami", "", nil
	return keepMovement(ctx, tx, m)
}
