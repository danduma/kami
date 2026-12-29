package company

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"slices"
	"strings"
	"time"

	"kami/internal/shared"
)

// Match says which paper a bank line pays, in the currency of the paper.
type Match struct {
	Paper  string `json:"paper"`
	Amount Amount `json:"amount"`
}

// Movement is a line of a bank or cash account.
type Movement struct {
	ID         string       `json:"-"`
	Account    string       `json:"account"`
	Day        string       `json:"day"`
	Amount     Amount       `json:"amount"`
	Name       string       `json:"name,omitempty"`
	Text       string       `json:"text,omitempty"`
	IBAN       string       `json:"iban,omitempty"`
	Reference  string       `json:"reference,omitempty"`
	BankID     string       `json:"bankId,omitempty"`
	Category   string       `json:"category,omitempty"`
	Party      string       `json:"party,omitempty"`
	Matches    []Match      `json:"matches,omitempty"`
	State      string       `json:"state,omitempty"`
	Question   string       `json:"question,omitempty"`
	Suggestion *Suggestion  `json:"suggestion,omitempty"`
	Transfer   string       `json:"transfer,omitempty"`
	Commitment string       `json:"commitment,omitempty"`
	Rate       float64      `json:"rate,omitempty"`
	RateOn     string       `json:"rateOn,omitempty"`
	Receipt    *shared.File `json:"receipt,omitempty"`
	NoReceipt  bool         `json:"noReceipt,omitempty"`
	Source     string       `json:"source,omitempty"`
	By         string       `json:"by,omitempty"`
	Month      string       `json:"month,omitempty"`
	Note       string       `json:"note,omitempty"`
}

// Suggestion is what a line probably is. One tap makes it so.
type Suggestion struct {
	Category string  `json:"category,omitempty"`
	Party    string  `json:"party,omitempty"`
	Matches  []Match `json:"matches,omitempty"`
	Transfer string  `json:"transfer,omitempty"`
}

// Account is a bank account, the till, a card, a loan or a payment service.
type Account struct {
	ID       string  `json:"id"`
	Name     string  `json:"name"`
	Kind     string  `json:"kind"`
	Currency string  `json:"currency"`
	IBAN     string  `json:"iban,omitempty"`
	Opening  *Amount `json:"opening,omitempty"`
	OpenedOn string  `json:"openedOn,omitempty"`
	// OpeningRate is what one of its currency was worth then.
	OpeningRate float64 `json:"openingRate,omitempty"`
	Balance     *Amount `json:"balance,omitempty"`
	BalanceOn   string  `json:"balanceOn,omitempty"`
	Private     bool    `json:"private,omitempty"`
	Archived    bool    `json:"archived,omitempty"`
}

func account(ctx context.Context, tx *shared.Tx, id string) (Account, error) {
	a := Account{}
	r, err := tx.Get(ctx, "accounts", id)
	if err != nil {
		return a, shared.Refuse("there is no account %q", id)
	}
	err = r.Read(&a)
	a.ID, a.Currency = id, strings.ToUpper(a.Currency)
	return a, err
}

func movement(ctx context.Context, tx *shared.Tx, id string) (Movement, error) {
	m := Movement{}
	r, err := tx.Get(ctx, "movements", id)
	if err != nil {
		return m, shared.Refuse("there is no bank line %q", id)
	}
	err = r.Read(&m)
	m.ID = id
	return m, err
}

// movements reads lines in the order of their days.
func movements(ctx context.Context, tx *shared.Tx, where map[string]any) ([]Movement, error) {
	records, err := tx.All(ctx, "movements", where)
	if err != nil {
		return nil, err
	}
	all := make([]Movement, len(records))
	for i, r := range records {
		if err := r.Read(&all[i]); err != nil {
			return nil, err
		}
		all[i].ID = r.ID
	}
	slices.SortFunc(all, func(a, b Movement) int { return cmp.Or(cmp.Compare(a.Day, b.Day), cmp.Compare(a.ID, b.ID)) })
	return all, nil
}

// keepMovement saves what commands may change of a line.
func keepMovement(ctx context.Context, tx *shared.Tx, m Movement) error {
	set := map[string]any{"account": m.Account, "day": m.Day, "month": m.Day[:7], "amount": m.Amount, "name": orNil(m.Name), "text": orNil(m.Text), "iban": orNil(m.IBAN), "reference": orNil(m.Reference), "bankId": orNil(m.BankID),
		"category": orNil(m.Category), "party": orNil(m.Party), "state": m.State, "question": orNil(m.Question), "transfer": orNil(m.Transfer), "commitment": orNil(m.Commitment), "by": orNil(m.By), "source": orNil(m.Source),
		"matches": nil, "suggestion": nil, "rate": nil, "rateOn": orNil(m.RateOn), "note": orNil(m.Note), "receipt": nil, "noReceipt": nil}
	if len(m.Matches) > 0 {
		set["matches"] = m.Matches
	}
	if m.Suggestion != nil {
		set["suggestion"] = m.Suggestion
	}
	if m.Rate != 0 {
		set["rate"] = m.Rate
	}
	if m.Receipt != nil {
		set["receipt"] = m.Receipt
	}
	if m.NoReceipt {
		set["noReceipt"] = true
	}
	_, err := tx.Put(ctx, "movements", m.ID, set)
	return err
}

func (s *Service) movementCommands() []shared.Command {
	remove := command("movement.remove", "Deletes a line that was written by hand. A line of the bank stays; leave it out with movement.answer.", `{"id":"id"}`, false, s.removeMovement)
	return []shared.Command{
		command("movement.import", "Brings in the lines of a bank statement. A line that is there already is not added again, so overlapping files are fine. Amounts are signed: what went out is negative. balance is what the bank says at the end of a day. Then the lines are sorted.",
			`{"account":"id","source":"december.xml","lines":[{"day":"2026-12-30","amount":-11900,"name":"Paper Mill","text":"Invoice 4711","iban":"","reference":"","bankId":""}],"balance":{"on":"2026-12-30","amount":523000}}`, false, s.importMovements),
		command("movement.add", "Writes a line by hand, for cash or an account without statements.", `{"account":"id","day":"2026-12-30","amount":-1250,"name":"Post office","text":"Stamps","category":"","party":"","receipt":{}}`, false, func(ctx context.Context, tx *shared.Tx, in movementInput) (any, error) {
			id, err := s.addMovement(ctx, tx, in)
			if err != nil {
				return nil, err
			}
			m, err := movement(ctx, tx, id)
			if err == nil && m.State == "question" {
				_, err = s.sort(ctx, tx, []string{id})
			}
			return map[string]string{"id": id}, err
		}),
		remove,
		command("movement.sort", "Goes through the open bank lines again: transfers, papers they pay, what repeats, and the learned rules. Gives the questions that are left, with earlier lines of the same name.", `{}`, false, func(ctx context.Context, tx *shared.Tx, _ struct{}) (any, error) {
			return s.sort(ctx, tx, nil)
		}),
		command("movement.answer", "What the owner said about bank lines: the category, whose it is, or that it is left out. learn makes a rule of it. others lists earlier lines of the same name that could be changed too; send their ids for that.",
			`{"ids":["id"],"category":"id","party":"","learn":true,"leaveOut":false,"noReceipt":false,"note":""}`, false, s.answerMovement),
		command("movement.suggest", "What you think a bank line is. sure sorts it, unless its amount is unusual; otherwise the owner is asked.", `{"id":"id","category":"id","party":"","sure":true,"question":""}`, false, s.suggestMovement),
		command("movement.match", "Says which papers a bank line pays, also in parts. Without an amount it is as much as is open. A line may pay several papers, and a paper may have several lines.", `{"id":"id","matches":[{"paper":"id","amount":11900}]}`, false, s.matchMovement),
		command("movement.unmatch", "Takes a line and its papers, or the two sides of a transfer, apart again.", `{"id":"id"}`, false, s.unmatchMovement),
		command("movement.transfer", "Says that two lines are one transfer between own accounts.", `{"id":"id","other":"id"}`, false, s.transferMovement),
		command("movement.rate", "The exchange rate for lines in another currency: how much of the main currency one unit was.", `{"currency":"USD","rate":0.92,"on":"2026-12-30","ids":[]}`, false, s.rateMovements),
	}
}

type bankLine struct {
	Day       string `json:"day"`
	Amount    int64  `json:"amount"`
	Name      string `json:"name"`
	Text      string `json:"text"`
	IBAN      string `json:"iban"`
	Reference string `json:"reference"`
	BankID    string `json:"bankId"`
}

type balanceInput struct {
	On     string `json:"on"`
	Amount int64  `json:"amount"`
}

type importInput struct {
	Account string        `json:"account"`
	Source  string        `json:"source"`
	Lines   []bankLine    `json:"lines"`
	Balance *balanceInput `json:"balance"`
}

func hashed(parts ...string) string {
	sum := sha256.Sum256([]byte(strings.Join(parts, "\x00")))
	return hex.EncodeToString(sum[:12])
}

func day(text string) error {
	if _, err := time.Parse(time.DateOnly, text); err != nil {
		return shared.Refuse("%q is no date such as 2026-12-30", text)
	}
	return nil
}

func (s *Service) importMovements(ctx context.Context, tx *shared.Tx, in importInput) (any, error) {
	a, err := account(ctx, tx, in.Account)
	if err != nil {
		return nil, err
	}
	closed, err := closedUntil(ctx, tx)
	if err != nil {
		return nil, err
	}
	first, last := "", ""
	for i, line := range in.Lines {
		if err := day(line.Day); err != nil {
			return nil, fmt.Errorf("line %d: %w", i+1, err)
		}
		if first == "" || line.Day < first {
			first = line.Day
		}
		last = max(last, line.Day)
	}
	there := []Movement{}
	if first != "" {
		if there, err = movements(ctx, tx, map[string]any{"account": in.Account, "day": map[string]any{"gte": first, "lte": last}}); err != nil {
			return nil, err
		}
	}
	byBank, onDay := map[string]int{}, map[string][]int{}
	for i, m := range there {
		if m.BankID != "" {
			byBank[m.BankID] = i
		}
		key := fmt.Sprint(m.Day, m.Amount.Amount)
		onDay[key] = append(onDay[key], i)
	}
	used := make([]bool, len(there))
	is := make([]int, len(in.Lines)) // Which line of the books it is, or -1.
	for i, line := range in.Lines {
		is[i] = -1
		if at, known := byBank[line.BankID]; known && line.BankID != "" {
			is[i], used[at] = at, true
		}
	}
	// A bank gives a line an id in one kind of file and none in another. Then as many lines of a
	// day and an amount as are there already are the same ones, those with the same words first.
	for _, exact := range []bool{true, false} {
		for i, line := range in.Lines {
			if is[i] >= 0 {
				continue
			}
			for _, at := range onDay[fmt.Sprint(line.Day, line.Amount)] {
				m := there[at]
				if used[at] || m.BankID != "" && line.BankID != "" || exact && plain(m.Name+m.Text) != plain(line.Name+line.Text) {
					continue
				}
				is[i], used[at] = at, true
				break
			}
		}
	}
	added, known, tooLate, ids := 0, 0, 0, []string{}
	taken := map[string]int{}
	for i, line := range in.Lines {
		if is[i] >= 0 {
			known++
			if m := there[is[i]]; m.BankID == "" && line.BankID != "" {
				if _, err := tx.Put(ctx, "movements", m.ID, map[string]any{"bankId": line.BankID}); err != nil {
					return nil, err
				}
			}
			continue
		}
		if line.Amount == 0 {
			continue // A note of the bank.
		}
		if line.Day[:7] <= closed {
			tooLate++
			continue
		}
		key := fmt.Sprint(line.Day, line.Amount, plain(line.Name+line.Text))
		taken[key]++
		m := Movement{ID: hashed(in.Account, cmp.Or(line.BankID, key+fmt.Sprint(taken[key], len(onDay[fmt.Sprint(line.Day, line.Amount)])))), Account: in.Account, Day: line.Day, Amount: Amount{line.Amount, a.Currency},
			Name: strings.TrimSpace(line.Name), Text: strings.TrimSpace(line.Text), IBAN: strings.ToUpper(strings.ReplaceAll(line.IBAN, " ", "")), Reference: strings.TrimSpace(line.Reference), BankID: line.BankID, State: "question", Source: cmp.Or(in.Source, "import")}
		if err := keepMovement(ctx, tx, m); err != nil {
			return nil, err
		}
		added, ids = added+1, append(ids, m.ID)
	}
	answer := map[string]any{"new": added, "known": known}
	if tooLate > 0 {
		answer["inClosedMonths"] = tooLate
		answer["hint"] = "These lines are new, but their month is closed. Open it with period.open and import the file again."
	}
	if in.Balance != nil {
		if err := day(in.Balance.On); err != nil {
			return nil, err
		}
		if in.Balance.On >= a.BalanceOn {
			a.Balance, a.BalanceOn = &Amount{in.Balance.Amount, a.Currency}, in.Balance.On
			if _, err := tx.Put(ctx, "accounts", a.ID, map[string]any{"balance": a.Balance, "balanceOn": a.BalanceOn}); err != nil {
				return nil, err
			}
		}
		if a.Opening == nil {
			sum, err := sumUntil(ctx, tx, a.ID, in.Balance.On)
			if err != nil {
				return nil, err
			}
			if first == "" { // The lines came before the balance.
				if there, err = movements(ctx, tx, map[string]any{"account": in.Account}); err != nil {
					return nil, err
				}
				if len(there) > 0 {
					first = min(there[0].Day, in.Balance.On)
				}
			}
			a.Opening, a.OpenedOn = &Amount{in.Balance.Amount - sum, a.Currency}, cmp.Or(first, in.Balance.On)
			if _, err := tx.Put(ctx, "accounts", a.ID, map[string]any{"opening": a.Opening, "openedOn": a.OpenedOn}); err != nil {
				return nil, err
			}
		}
		books, err := s.booked(ctx, tx, a, in.Balance.On)
		if err != nil {
			return nil, err
		}
		answer["balance"], answer["balanceIsRight"] = Amount{books, a.Currency}, books == in.Balance.Amount
		if books != in.Balance.Amount {
			answer["difference"] = Amount{in.Balance.Amount - books, a.Currency}
		}
	}
	sorted, err := s.sort(ctx, tx, ids)
	if err != nil {
		return nil, err
	}
	answer["clear"], answer["questions"] = sorted.Clear, len(sorted.Questions)
	return answer, nil
}

// sumUntil adds the lines of an account up to a day.
func sumUntil(ctx context.Context, tx *shared.Tx, account, until string) (int64, error) {
	all, err := movements(ctx, tx, map[string]any{"account": account, "day": map[string]any{"lte": until}})
	var sum int64
	for _, m := range all {
		sum += m.Amount.Amount
	}
	return sum, err
}

// booked is the balance of an account at the end of a day, as the books have it.
func (s *Service) booked(ctx context.Context, tx *shared.Tx, a Account, until string) (int64, error) {
	sum, err := sumUntil(ctx, tx, a.ID, until)
	if a.Opening != nil {
		sum += a.Opening.Amount
	}
	return sum, err
}

type movementInput struct {
	Account  string       `json:"account"`
	Day      string       `json:"day"`
	Amount   int64        `json:"amount"`
	Name     string       `json:"name"`
	Text     string       `json:"text"`
	Category string       `json:"category"`
	Party    string       `json:"party"`
	Receipt  *shared.File `json:"receipt"`
	Note     string       `json:"note"`
}

func (s *Service) addMovement(ctx context.Context, tx *shared.Tx, in movementInput) (string, error) {
	a, err := account(ctx, tx, in.Account)
	if err != nil {
		return "", err
	}
	in.Day = cmp.Or(in.Day, s.today())
	if err := day(in.Day); err != nil {
		return "", err
	}
	if in.Amount == 0 {
		return "", shared.Refuse("how much was it? amount is in cents, and negative when it went out")
	}
	if err := s.monthIsOpen(ctx, tx, in.Day); err != nil {
		return "", err
	}
	m := Movement{Account: in.Account, Day: in.Day, Amount: Amount{in.Amount, a.Currency}, Name: in.Name, Text: in.Text, Category: in.Category, Party: in.Party, Receipt: in.Receipt, Note: in.Note, State: "question", Source: "hand"}
	if in.Category != "" {
		if _, err := tx.Get(ctx, "categories", in.Category); err != nil {
			return "", shared.Refuse("there is no category %q", in.Category)
		}
		m.State, m.By = "clear", "owner"
	}
	made, err := tx.Put(ctx, "movements", "", map[string]any{"account": m.Account, "day": m.Day, "amount": m.Amount})
	if err != nil {
		return "", err
	}
	m.ID = made.ID
	return m.ID, keepMovement(ctx, tx, m)
}

func (s *Service) removeMovement(ctx context.Context, tx *shared.Tx, in struct{ ID string }) (any, error) {
	m, err := movement(ctx, tx, in.ID)
	if err != nil {
		return nil, err
	}
	if err := s.monthIsOpen(ctx, tx, m.Day); err != nil {
		return nil, err
	}
	if m.Source != "hand" || m.BankID != "" {
		return nil, shared.Refuse("the bank says that this happened, so it stays. Leave it out with movement.answer")
	}
	if _, err := s.unmatchMovement(ctx, tx, in); err != nil {
		return nil, err
	}
	return map[string]string{"id": m.ID}, tx.Delete(ctx, "movements", m.ID)
}

type matchPart struct {
	Paper  string `json:"paper"`
	Amount int64  `json:"amount"`
}

type matchInput struct {
	ID      string      `json:"id"`
	Matches []matchPart `json:"matches"`
}

func abs(n int64) int64 { return max(n, -n) }

func (s *Service) matchMovement(ctx context.Context, tx *shared.Tx, in matchInput) (any, error) {
	m, err := movement(ctx, tx, in.ID)
	if err != nil {
		return nil, err
	}
	if err := s.monthIsOpen(ctx, tx, m.Day); err != nil {
		return nil, err
	}
	if len(in.Matches) == 0 {
		return nil, shared.Refuse("name the papers that it pays")
	}
	if m.Transfer != "" {
		return nil, shared.Refuse("this line is a transfer between own accounts. Take it apart first, with movement.unmatch")
	}
	left, foreign, seen := abs(m.Amount.Amount), false, map[string]bool{}
	for _, match := range m.Matches {
		if match.Amount.Currency != m.Amount.Currency {
			return nil, shared.Refuse("this line pays a paper in another currency already")
		}
		seen[match.Paper], left = true, left-match.Amount.Amount
	}
	for _, part := range in.Matches {
		if seen[part.Paper] {
			return nil, shared.Refuse("this line is with that paper already")
		}
		seen[part.Paper] = true
		p, err := paper(ctx, tx, part.Paper)
		if err != nil {
			return nil, err
		}
		if p.Gross == nil || p.Issued == "" || !slices.Contains([]string{"invoice", "credit", "bill", "receipt"}, p.Kind) {
			return nil, shared.Refuse("%s is nothing that is paid", cmp.Or(p.Number, "this paper"))
		}
		back := p.cents(p.Gross) < 0 // A bill that gives money back.
		if (m.Amount.Amount > 0) != (p.comesIn() != back) {
			return nil, shared.Refuse("the money goes the other way: %s does not fit %s", m.Amount, cmp.Or(p.Number, "this paper"))
		}
		open := abs(p.cents(p.Open))
		foreign = foreign || p.Currency != m.Amount.Currency
		amount := part.Amount
		switch {
		case foreign && (len(in.Matches) > 1 || len(m.Matches) > 0):
			return nil, shared.Refuse("a line in another currency pays one paper")
		case foreign:
			amount = cmp.Or(amount, open)
			m.Rate, m.RateOn, left = float64(abs(m.Amount.Amount))/float64(amount), m.Day, 0
			if b, err := business(ctx, tx); err != nil {
				return nil, err
			} else if b.Currency != m.Amount.Currency { // The rate is only useful to the main currency.
				m.Rate, m.RateOn = 0, ""
			}
		default:
			amount = cmp.Or(amount, min(open, left))
			if amount > left {
				return nil, shared.Refuse("only %s of this line are left", Amount{left, m.Amount.Currency})
			}
			left -= amount
		}
		if amount <= 0 || amount > open {
			return nil, shared.Refuse("%s has %s open", cmp.Or(p.Number, "this paper"), Amount{open, p.Currency})
		}
		m.Matches = append(m.Matches, Match{p.ID, Amount{amount, p.Currency}})
		m.Party, m.Category = cmp.Or(m.Party, p.Party), cmp.Or(m.Category, p.Category)
		if err := pay(ctx, tx, p, m, amount); err != nil {
			return nil, err
		}
	}
	m.State, m.By, m.Question, m.Suggestion = "clear", "match", "", nil
	if left > 0 {
		m.State, m.By, m.Question = "question", "", fmt.Sprintf("What are the other %s?", Amount{left, m.Amount.Currency})
	} else if m.Category == "" {
		if m.Category, err = usual(ctx, tx, m.Amount.Amount > 0); err != nil {
			return nil, err
		}
		if m.Category == "" {
			m.State, m.By, m.Question = "question", "", "What was it for?"
		}
	}
	return map[string]any{"id": m.ID, "state": m.State, "left": Amount{left, m.Amount.Currency}}, keepMovement(ctx, tx, m)
}

// usual is the category of what customers pay. What goes out has none that is usual.
func usual(ctx context.Context, tx *shared.Tx, in bool) (string, error) {
	if !in {
		return "", nil
	}
	if _, err := tx.Get(ctx, "categories", "sales"); err == nil {
		return "sales", nil
	}
	all, err := tx.All(ctx, "categories", map[string]any{"kind": "income"})
	if err != nil || len(all) != 1 {
		return "", err
	}
	return all[0].ID, nil
}

// pay writes a payment on its paper.
func pay(ctx context.Context, tx *shared.Tx, p Paper, m Movement, amount int64) error {
	if p.cents(p.Gross) < 0 {
		amount = -amount
	}
	p.Payments = append(p.Payments, Payment{On: m.Day, Amount: *p.money(amount), Movement: m.ID})
	return keepPayments(ctx, tx, p)
}

func keepPayments(ctx context.Context, tx *shared.Tx, p Paper) error {
	if p.Kind == "credit" { // Open is only what goes back to the customer.
		var paid int64
		for _, payment := range p.Payments {
			paid += payment.Amount.Amount
		}
		before := p.cents(p.Open) + p.cents(p.Paid)
		p.Paid, p.Open, p.State, p.PaidOn = p.money(paid), p.money(before-paid), "open", ""
		if before == paid {
			p.State = "paid"
		}
	} else {
		p.settle()
	}
	set := map[string]any{"payments": p.Payments, "paid": nil, "open": p.Open, "state": p.State, "paidOn": orNil(p.PaidOn)}
	if len(p.Payments) == 0 {
		set["payments"] = nil
	}
	if p.cents(p.Paid) != 0 {
		set["paid"] = p.Paid
	}
	_, err := tx.Put(ctx, "papers", p.ID, set)
	return err
}

func (s *Service) unmatchMovement(ctx context.Context, tx *shared.Tx, in struct{ ID string }) (any, error) {
	m, err := movement(ctx, tx, in.ID)
	if err != nil {
		return nil, err
	}
	if err := s.monthIsOpen(ctx, tx, m.Day); err != nil {
		return nil, err
	}
	for _, match := range m.Matches {
		p, err := paper(ctx, tx, match.Paper)
		if err != nil {
			continue // Deleted since then.
		}
		p.Payments = slices.DeleteFunc(p.Payments, func(payment Payment) bool { return payment.Movement == m.ID })
		if err := keepPayments(ctx, tx, p); err != nil {
			return nil, err
		}
	}
	if m.Transfer != "" {
		if other, err := movement(ctx, tx, m.Transfer); err == nil {
			other.Transfer, other.State, other.Category, other.By = "", "question", "", ""
			if err := keepMovement(ctx, tx, other); err != nil {
				return nil, err
			}
		}
	}
	m.Matches, m.Transfer, m.State, m.Category, m.By, m.Question, m.Rate, m.RateOn = nil, "", "question", "", "", "", 0, ""
	return map[string]string{"id": m.ID}, keepMovement(ctx, tx, m)
}

func (s *Service) transferMovement(ctx context.Context, tx *shared.Tx, in struct{ ID, Other string }) (any, error) {
	one, err := movement(ctx, tx, in.ID)
	if err != nil {
		return nil, err
	}
	two, err := movement(ctx, tx, in.Other)
	if err != nil {
		return nil, err
	}
	for _, m := range []Movement{one, two} {
		if err := s.monthIsOpen(ctx, tx, m.Day); err != nil {
			return nil, err
		}
		if len(m.Matches) > 0 || m.Transfer != "" {
			return nil, shared.Refuse("%s of %s belongs to something else already", m.Amount, m.Day)
		}
	}
	if one.Account == two.Account || (one.Amount.Amount > 0) == (two.Amount.Amount > 0) || one.Amount.Currency == two.Amount.Currency && one.Amount.Amount != -two.Amount.Amount {
		return nil, shared.Refuse("a transfer leaves one account and comes in on another, with the same amount")
	}
	return map[string]string{"id": one.ID, "other": two.ID}, transfer(ctx, tx, &one, &two, "owner")
}

func transfer(ctx context.Context, tx *shared.Tx, one, two *Movement, by string) error {
	category := ""
	if _, err := tx.Get(ctx, "categories", "transfer"); err == nil {
		category = "transfer"
	}
	for _, m := range []*Movement{one, two} {
		m.State, m.By, m.Category, m.Question, m.Suggestion = "clear", by, category, "", nil
	}
	one.Transfer, two.Transfer = two.ID, one.ID
	if err := keepMovement(ctx, tx, *one); err != nil {
		return err
	}
	return keepMovement(ctx, tx, *two)
}

func (s *Service) rateMovements(ctx context.Context, tx *shared.Tx, in struct {
	Currency string   `json:"currency"`
	Rate     float64  `json:"rate"`
	On       string   `json:"on"`
	IDs      []string `json:"ids"`
}) (any, error) {
	if in.Rate <= 0 || in.Rate > 1e9 {
		return nil, shared.Refuse("the rate is how much of the main currency one unit was, such as 0.92")
	}
	if err := day(in.On); err != nil {
		return nil, err
	}
	all, err := movements(ctx, tx, map[string]any{"month": in.On[:7]})
	if err != nil {
		return nil, err
	}
	changed := 0
	for _, m := range all {
		// Without ids it is for the lines of that day, and never for those that have a rate.
		if m.Amount.Currency != strings.ToUpper(in.Currency) || len(in.IDs) > 0 && !slices.Contains(in.IDs, m.ID) || len(in.IDs) == 0 && (m.Day != in.On || m.Rate != 0) {
			continue
		}
		if err := s.monthIsOpen(ctx, tx, m.Day); err != nil {
			return nil, err
		}
		if _, err := tx.Put(ctx, "movements", m.ID, map[string]any{"rate": in.Rate, "rateOn": in.On}); err != nil {
			return nil, err
		}
		changed++
	}
	return map[string]int{"changed": changed}, nil
}
