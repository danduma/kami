package company

import (
	"cmp"
	"context"
	"fmt"
	"maps"
	"slices"
	"strings"
	"time"
	"unicode"

	"kami/internal/shared"
)

// Question is a bank line that nobody can sort yet, with what is known about it.
type Question struct {
	ID         string      `json:"id"`
	Day        string      `json:"day"`
	Amount     Amount      `json:"amount"`
	Name       string      `json:"name,omitempty"`
	Text       string      `json:"text,omitempty"`
	Question   string      `json:"question,omitempty"`
	Suggestion *Suggestion `json:"suggestion,omitempty"`
	// Before are earlier lines of the same name, as examples.
	Before []Earlier `json:"before,omitempty"`
}

type Earlier struct {
	Day      string `json:"day"`
	Amount   Amount `json:"amount"`
	Category string `json:"category"`
	Party    string `json:"party,omitempty"`
}

// Sorted is what came of going through the lines.
type Sorted struct {
	Clear     int        `json:"clear"`
	Questions []Question `json:"questions"`
	More      int        `json:"more,omitempty"` // Questions that are not listed.
}

type rule struct {
	ID       string  `json:"-"`
	Contains string  `json:"contains"`
	Sign     string  `json:"sign"`
	Category string  `json:"category"`
	Party    string  `json:"party"`
	Used     float64 `json:"used"`
	changed  bool
}

// normal keeps letters and digits only, so that "RE 2026/0012" and "re2026-0012" are the same.
func normal(text string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsNumber(r) {
			return unicode.ToUpper(r)
		}
		return -1
	}, text)
}

// mentions says whether the number of a paper stands in the text of a bank line.
func mentions(text, number string) bool {
	want := normal(number)
	if len(want) < 3 {
		return false
	}
	if len(want) >= 7 {
		return strings.Contains(normal(text), want)
	}
	// A short number has to stand alone, or it is found within every IBAN.
	parts := strings.FieldsFunc(text, unicode.IsSpace)
	return slices.ContainsFunc(parts, func(part string) bool { return normal(part) == want })
}

// alike says whether two names are probably the same firm.
func alike(a, b string) bool {
	one, two := plain(a), plain(b)
	if one == "" || two == "" {
		return false
	}
	if one == two {
		return true
	}
	words := func(text string) []string {
		return slices.DeleteFunc(strings.FieldsFunc(text, func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsNumber(r) }), func(w string) bool {
			return len([]rune(w)) < 3 || slices.Contains([]string{"gmbh", "mbh", "ltd", "inc", "llc", "corp", "limited", "sarl", "sas", "srl", "the", "und", "and", "company", "group", "herr", "frau"}, w)
		})
	}
	short, long := words(one), words(two)
	if len(short) > len(long) {
		short, long = long, short
	}
	if len(short) == 0 {
		return false
	}
	for _, w := range short {
		if !slices.Contains(long, w) {
			return false
		}
	}
	return true
}

func daysBetween(a, b string) int {
	one, _ := time.Parse(time.DateOnly, a)
	two, _ := time.Parse(time.DateOnly, b)
	return int(two.Sub(one).Hours() / 24)
}

// sorter holds what the lines are compared with.
type sorter struct {
	*Service
	tx          *shared.Tx
	accounts    map[string]Account
	papers      []Paper
	parties     map[string]Party
	commitments []Commitment
	rules       []rule
	all         []Movement // Of the last two years.
	closed      string
}

func (s *Service) sorter(ctx context.Context, tx *shared.Tx) (*sorter, error) {
	w := &sorter{Service: s, tx: tx, accounts: map[string]Account{}, parties: map[string]Party{}}
	var err error
	if w.closed, err = closedUntil(ctx, tx); err != nil {
		return nil, err
	}
	accounts, err := tx.All(ctx, "accounts", nil)
	if err != nil {
		return nil, err
	}
	for _, r := range accounts {
		var a Account
		if err := r.Read(&a); err != nil {
			return nil, err
		}
		a.ID = r.ID
		w.accounts[r.ID] = a
	}
	papers, err := tx.All(ctx, "papers", map[string]any{"state": map[string]any{"in": []any{"open", "part"}}})
	if err != nil {
		return nil, err
	}
	for _, r := range papers {
		p := Paper{}
		if err := r.Read(&p); err != nil {
			return nil, err
		}
		p.ID = r.ID
		if p.cents(p.Open) != 0 && slices.Contains([]string{"invoice", "credit", "bill", "receipt"}, p.Kind) {
			w.papers = append(w.papers, p)
		}
	}
	parties, err := tx.All(ctx, "parties", nil)
	if err != nil {
		return nil, err
	}
	for _, r := range parties {
		p := Party{}
		if err := r.Read(&p); err != nil {
			return nil, err
		}
		p.ID = r.ID
		w.parties[r.ID] = p
	}
	if w.commitments, err = commitments(ctx, tx); err != nil {
		return nil, err
	}
	rules, err := tx.All(ctx, "rules", nil)
	if err != nil {
		return nil, err
	}
	for _, r := range rules {
		one := rule{ID: r.ID}
		if err := r.Read(&one); err != nil {
			return nil, err
		}
		w.rules = append(w.rules, one)
	}
	// The longest rule is the most exact one.
	slices.SortFunc(w.rules, func(a, b rule) int {
		return cmp.Or(cmp.Compare(len(b.Contains), len(a.Contains)), cmp.Compare(a.ID, b.ID))
	})
	w.all, err = movements(ctx, tx, map[string]any{"day": map[string]any{"gte": s.now().AddDate(-2, 0, 0).Format(time.DateOnly)}})
	return w, err
}

// sort goes through the open lines, or through those with the ids given.
func (s *Service) sort(ctx context.Context, tx *shared.Tx, ids []string) (Sorted, error) {
	done := Sorted{Questions: []Question{}}
	if ids != nil && len(ids) == 0 {
		return done, nil
	}
	w, err := s.sorter(ctx, tx)
	if err != nil {
		return done, err
	}
	for i := range w.all {
		m := &w.all[i]
		if m.State != "question" || m.Month <= w.closed || ids != nil && !slices.Contains(ids, m.ID) {
			continue
		}
		clear, err := w.one(ctx, m)
		if err != nil {
			return done, err
		}
		if clear {
			done.Clear++
			continue
		}
		if len(done.Questions) == 100 {
			done.More++
			continue
		}
		done.Questions = append(done.Questions, Question{m.ID, m.Day, m.Amount, m.Name, m.Text, m.Question, m.Suggestion, w.before(*m)})
	}
	for _, r := range w.rules {
		if r.changed {
			if _, err := tx.Put(ctx, "rules", r.ID, map[string]any{"used": r.Used}); err != nil {
				return done, err
			}
		}
	}
	return done, nil
}

// before gives earlier lines of the same name that are clear, the newest first.
func (w *sorter) before(m Movement) []Earlier {
	var found []Earlier
	for i := len(w.all) - 1; i >= 0 && len(found) < 5; i-- {
		if e := w.all[i]; e.ID != m.ID && e.State == "clear" && e.Category != "" && m.Name != "" && plain(e.Name) == plain(m.Name) {
			found = append(found, Earlier{e.Day, e.Amount, e.Category, e.Party})
		}
	}
	return found
}

// one sorts a line, or says what it asks. A line that somebody asked something about keeps its
// question.
func (w *sorter) one(ctx context.Context, m *Movement) (bool, error) {
	if len(m.Matches) > 0 { // A part of it is still open.
		return false, nil
	}
	if done, err := w.transfer(ctx, m); done || err != nil {
		return done, err
	}
	if done, err := w.pays(ctx, m); done || err != nil {
		return done, err
	}
	if done, err := w.repeats(ctx, m); done || err != nil {
		return done, err
	}
	for i := range w.rules {
		r := &w.rules[i]
		if r.Sign == "in" && m.Amount.Amount < 0 || r.Sign == "out" && m.Amount.Amount > 0 || !strings.Contains(plain(m.Name+" "+m.Text+" "+m.IBAN), plain(r.Contains)) {
			continue
		}
		r.Used++
		r.changed = true
		m.Party = cmp.Or(m.Party, r.Party)
		if w.unusual(*m, r.Category) {
			m.Suggestion, m.Question = &Suggestion{Category: r.Category, Party: r.Party}, "This is much more than usual. Is it right?"
			return false, keepMovement(ctx, w.tx, *m)
		}
		m.Category, m.State, m.By, m.Question, m.Suggestion = r.Category, "clear", "rule", "", nil
		return true, keepMovement(ctx, w.tx, *m)
	}
	return false, keepMovement(ctx, w.tx, *m)
}

// unusual says whether an amount is far from the earlier ones of the same name.
func (w *sorter) unusual(m Movement, category string) bool {
	var most int64
	n := 0
	for _, e := range w.all {
		if e.ID != m.ID && e.State == "clear" && e.Category == category && plain(e.Name) == plain(m.Name) && e.Amount.Currency == m.Amount.Currency && (e.Amount.Amount > 0) == (m.Amount.Amount > 0) {
			most, n = max(most, abs(e.Amount.Amount)), n+1
		}
	}
	return n >= 2 && abs(m.Amount.Amount) > 3*most
}

func (w *sorter) transfer(ctx context.Context, m *Movement) (bool, error) {
	var maybe []*Movement
	for i := range w.all {
		o := &w.all[i]
		if o.Account == m.Account || o.Transfer != "" || len(o.Matches) > 0 || o.State == "left-out" || o.Month <= w.closed || o.Amount.Currency != m.Amount.Currency || o.Amount.Amount != -m.Amount.Amount || abs(int64(daysBetween(m.Day, o.Day))) > 5 {
			continue
		}
		maybe = append(maybe, o)
	}
	if len(maybe) == 0 {
		return false, nil
	}
	names := func(m Movement, other string) bool {
		iban := normal(w.accounts[other].IBAN)
		return iban != "" && strings.Contains(normal(m.IBAN+" "+m.Text+" "+m.Reference), iban)
	}
	for _, o := range maybe {
		if o.State == "question" && (names(*m, o.Account) || names(*o, m.Account)) {
			return true, transfer(ctx, w.tx, m, o, "match")
		}
	}
	if len(maybe) == 1 && maybe[0].State == "question" {
		m.Suggestion, m.Question = &Suggestion{Transfer: maybe[0].ID}, "Is it a transfer from or to "+w.accounts[maybe[0].Account].Name+"?"
	}
	return false, nil
}

// pays finds the papers that a line pays. It is clear when the number and the amount agree, or
// when the sender and the amount do and there is only one.
func (w *sorter) pays(ctx context.Context, m *Movement) (bool, error) {
	text := m.Reference + " " + m.Text
	named, equal := []Paper{}, []Paper{}
	var sum int64
	for _, p := range w.papers {
		if p.cents(p.Open) == 0 || p.Currency != m.Amount.Currency || (m.Amount.Amount > 0) != (p.comesIn() != (p.cents(p.Gross) < 0)) {
			continue
		}
		if mentions(text, p.Number) {
			named, sum = append(named, p), sum+abs(p.cents(p.Open))
		}
		if abs(p.cents(p.Open)) == abs(m.Amount.Amount) {
			equal = append(equal, p)
		}
	}
	from := func(p Paper) bool {
		who := w.parties[p.Party]
		return who.IBAN != "" && normal(who.IBAN) == normal(m.IBAN) || alike(m.Name, p.PartyName) || alike(m.Name, who.Name) || alike(m.Name, who.LegalName)
	}
	accept := func(papers []Paper) (bool, error) {
		in := matchInput{ID: m.ID}
		for _, p := range papers {
			in.Matches = append(in.Matches, matchPart{Paper: p.ID})
		}
		if _, err := w.matchMovement(ctx, w.tx, in); err != nil {
			return false, err
		}
		for i := range w.papers {
			if slices.ContainsFunc(papers, func(p Paper) bool { return p.ID == w.papers[i].ID }) {
				w.papers[i].Open = w.papers[i].money(0)
			}
		}
		is, err := movement(ctx, w.tx, m.ID)
		*m = is
		return is.State == "clear", err
	}
	if len(named) > 0 && sum == abs(m.Amount.Amount) {
		return accept(named)
	}
	var same []Paper
	for _, p := range equal {
		if from(p) {
			same = append(same, p)
		}
	}
	if len(same) == 1 && len(named) == 0 {
		return accept(same)
	}
	suggest, question := named, ""
	switch {
	case len(named) > 0 && sum > abs(m.Amount.Amount):
		question = fmt.Sprintf("It names %s, but %s is less than is open. Was it a part, or a discount?", numbers(named), Amount{abs(m.Amount.Amount), m.Amount.Currency})
	case len(named) > 0:
		question = fmt.Sprintf("It names %s, but is more than is open. What is the rest?", numbers(named))
	case len(same) > 1:
		suggest, question = same[:1], "Which of these does it pay: "+numbers(same)+"?"
	case len(equal) == 1:
		suggest, question = equal, fmt.Sprintf("Does it pay %s of %s? The amount fits, the name does not.", numbers(equal), equal[0].PartyName)
	default:
		return false, nil
	}
	m.Suggestion, m.Question = &Suggestion{}, question
	left := abs(m.Amount.Amount)
	for _, p := range suggest {
		if part := min(left, abs(p.cents(p.Open))); part > 0 {
			m.Suggestion.Matches, left = append(m.Suggestion.Matches, Match{p.ID, *p.money(part)}), left-part
		}
	}
	return false, nil
}

func numbers(papers []Paper) string {
	var all []string
	for _, p := range papers {
		all = append(all, cmp.Or(p.Number, p.Title, "a paper of "+p.Issued))
	}
	return strings.Join(all, ", ")
}

// repeats finds the rent, the wages and the like.
func (w *sorter) repeats(ctx context.Context, m *Movement) (bool, error) {
	for i := range w.commitments {
		c := &w.commitments[i]
		if c.Ended || c.Template != "" || c.Category == "" || c.Amount.Currency != m.Amount.Currency || (c.Flow == "in") != (m.Amount.Amount > 0) || c.Account != "" && c.Account != m.Account {
			continue
		}
		window := map[string]int{"week": 3, "month": 12, "quarter": 25, "year": 40}[c.Every]
		if window == 0 {
			window = 20
		}
		if abs(int64(daysBetween(m.Day, c.Next))) > int64(window) {
			continue
		}
		who := w.parties[c.Party]
		if !alike(m.Name, who.Name) && !alike(m.Name, who.LegalName) && !alike(m.Name, c.Name) && !strings.Contains(plain(m.Text), plain(c.Name)) {
			continue
		}
		off := abs(abs(m.Amount.Amount) - c.Amount.Amount)
		if off > 0 && (!c.Estimate || off*4 > c.Amount.Amount) {
			m.Suggestion, m.Question = &Suggestion{Category: c.Category, Party: c.Party}, fmt.Sprintf("%s is usually %s. Did it change?", c.Name, c.Amount)
			return false, keepMovement(ctx, w.tx, *m)
		}
		m.Category, m.Party, m.Commitment, m.State, m.By, m.Question, m.Suggestion = c.Category, cmp.Or(m.Party, c.Party), c.ID, "clear", "match", "", nil
		if err := keepMovement(ctx, w.tx, *m); err != nil {
			return false, err
		}
		if err := advance(ctx, w.tx, c.ID, m.Day); err != nil {
			return false, err
		}
		next, err := commitment(ctx, w.tx, c.ID)
		*c = next
		return true, err
	}
	return false, nil
}

func (s *Service) answerMovement(ctx context.Context, tx *shared.Tx, in struct {
	ID        string   `json:"id"`
	IDs       []string `json:"ids"`
	Category  string   `json:"category"`
	Party     string   `json:"party"`
	Learn     *bool    `json:"learn"`
	LeaveOut  bool     `json:"leaveOut"`
	NoReceipt bool     `json:"noReceipt"`
	Note      string   `json:"note"`
}) (any, error) {
	if in.ID != "" {
		in.IDs = append(in.IDs, in.ID)
	}
	if len(in.IDs) == 0 {
		return nil, shared.Refuse("name the bank lines in ids")
	}
	if in.Category != "" {
		if _, err := tx.Get(ctx, "categories", in.Category); err != nil {
			return nil, shared.Refuse("there is no category %q", in.Category)
		}
	} else if !in.LeaveOut && !in.NoReceipt && in.Party == "" && in.Note == "" {
		return nil, shared.Refuse("say the category, or leaveOut for a line that is not of the business")
	}
	names, signs := map[string]bool{}, map[bool]bool{}
	for _, id := range in.IDs {
		m, err := movement(ctx, tx, id)
		if err != nil {
			return nil, err
		}
		if err := s.monthIsOpen(ctx, tx, m.Day); err != nil {
			return nil, err
		}
		if in.LeaveOut {
			if len(m.Matches) > 0 || m.Transfer != "" {
				return nil, shared.Refuse("%s of %s belongs to a paper or a transfer. Take that apart first, with movement.unmatch", m.Amount, m.Day)
			}
			m.State, m.Category = "left-out", ""
		}
		if in.Category != "" {
			m.State, m.Category = "clear", in.Category
			if len(m.Matches) == 1 && m.Matches[0].Amount.Amount == abs(m.Amount.Amount) { // It was only asked what the paper is for.
				if p, err := paper(ctx, tx, m.Matches[0].Paper); err == nil && p.Category == "" && !p.From.outside() {
					if _, err := tx.Put(ctx, "papers", p.ID, map[string]any{"category": in.Category}); err != nil {
						return nil, err
					}
				}
			}
		}
		m.Party, m.Note, m.NoReceipt = cmp.Or(in.Party, m.Party), cmp.Or(in.Note, m.Note), in.NoReceipt || m.NoReceipt
		if m.State != "question" {
			m.By, m.Question, m.Suggestion = "owner", "", nil
		}
		if err := keepMovement(ctx, tx, m); err != nil {
			return nil, err
		}
		if m.Name != "" {
			names[plain(m.Name)], signs[m.Amount.Amount > 0] = true, true
		}
	}
	answer := map[string]any{"changed": len(in.IDs)}
	if in.Category == "" || in.Learn != nil && !*in.Learn || len(names) != 1 || len(signs) != 1 {
		return answer, nil
	}
	name := slices.Collect(maps.Keys(names))[0]
	sign := "out"
	if signs[true] {
		sign = "in"
	}
	rules, err := tx.All(ctx, "rules", map[string]any{"contains": name, "sign": sign})
	if err != nil {
		return nil, err
	}
	id := ""
	if len(rules) > 0 {
		id = rules[0].ID
	}
	kept, err := tx.Put(ctx, "rules", id, map[string]any{"contains": name, "sign": sign, "category": in.Category, "party": orNil(in.Party)})
	if err != nil {
		return nil, err
	}
	answer["rule"] = kept.ID
	// The other lines of this name: those that ask, and those that were sorted another way.
	all, err := movements(ctx, tx, map[string]any{"day": map[string]any{"gte": s.now().AddDate(-2, 0, 0).Format(time.DateOnly)}})
	if err != nil {
		return nil, err
	}
	closed, err := closedUntil(ctx, tx)
	if err != nil {
		return nil, err
	}
	var others []map[string]any
	for _, m := range all {
		if !slices.Contains(in.IDs, m.ID) && plain(m.Name) == name && (m.Amount.Amount > 0) == signs[true] && m.Month > closed && len(m.Matches) == 0 && m.Transfer == "" && m.State != "left-out" && (m.State == "question" || m.Category != in.Category) {
			others = append(others, map[string]any{"id": m.ID, "day": m.Day, "amount": m.Amount, "category": m.Category, "state": m.State})
		}
	}
	if len(others) > 0 {
		answer["others"] = others
	}
	return answer, nil
}

func (s *Service) suggestMovement(ctx context.Context, tx *shared.Tx, in struct {
	ID       string `json:"id"`
	Category string `json:"category"`
	Party    string `json:"party"`
	Sure     bool   `json:"sure"`
	Question string `json:"question"`
}) (any, error) {
	m, err := movement(ctx, tx, in.ID)
	if err != nil {
		return nil, err
	}
	if err := s.monthIsOpen(ctx, tx, m.Day); err != nil {
		return nil, err
	}
	if m.State != "question" {
		return map[string]any{"id": m.ID, "state": m.State, "already": true}, nil
	}
	if _, err := tx.Get(ctx, "categories", in.Category); err != nil {
		return nil, shared.Refuse("there is no category %q", in.Category)
	}
	w := &sorter{Service: s, tx: tx}
	if w.all, err = movements(ctx, tx, map[string]any{"day": map[string]any{"gte": s.now().AddDate(-2, 0, 0).Format(time.DateOnly)}}); err != nil {
		return nil, err
	}
	// The first payment to somebody is asked about when it is a large one.
	known := len(w.before(m)) > 0
	var largest []int64
	for _, e := range w.all {
		if e.State == "clear" && e.Transfer == "" && e.Amount.Currency == m.Amount.Currency && (e.Amount.Amount > 0) == (m.Amount.Amount > 0) {
			largest = append(largest, abs(e.Amount.Amount))
		}
	}
	slices.Sort(largest)
	large := len(largest) >= 10 && abs(m.Amount.Amount) > largest[len(largest)*9/10]
	if in.Sure && len(m.Matches) == 0 && !w.unusual(m, in.Category) && (known || !large) {
		m.State, m.Category, m.By, m.Party, m.Question, m.Suggestion = "clear", in.Category, "kami", cmp.Or(m.Party, in.Party), "", nil
	} else {
		m.Suggestion, m.Question = &Suggestion{Category: in.Category, Party: in.Party}, cmp.Or(in.Question, m.Question)
	}
	return map[string]string{"id": m.ID, "state": m.State}, keepMovement(ctx, tx, m)
}
