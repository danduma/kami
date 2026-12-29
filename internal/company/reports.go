package company

import (
	"cmp"
	"context"
	"math"
	"slices"
	"strings"
	"time"

	"kami/internal/currency"
	"kami/internal/shared"
)

type category struct {
	ID      string   `json:"-"`
	Name    string   `json:"name"`
	Kind    string   `json:"kind"`
	Number  string   `json:"number"`
	TaxRate *float64 `json:"taxRate"`
	Receipt bool     `json:"receipt"`
}

func (s *Service) categories(ctx context.Context, tx *shared.Tx) (map[string]category, error) {
	records, err := tx.All(ctx, "categories", nil)
	if err != nil {
		return nil, err
	}
	all := map[string]category{}
	for _, r := range records {
		c := category{}
		if err := r.Read(&c); err != nil {
			return nil, err
		}
		c.ID = r.ID
		all[r.ID] = c
	}
	return all, nil
}

func (s *Service) reportCommands() []shared.Command {
	return []shared.Command{
		command("country", "What the authorities of a country ask of invoices: the rates, how long papers are kept, whether an approved program or a platform is needed, with the pages and the day this was checked. counts false: an invoice of Kami does not count there; connect the system that does.",
			`{"country":"DE"}`, true, func(ctx context.Context, tx *shared.Tx, in struct{ Country string }) (any, error) {
				b, err := business(ctx, tx)
				return s.rules(cmp.Or(in.Country, b.Country)), err
			}),
		command("report", "Adds things up, so that nobody else has to. name is open (what customers and the business still owe), balances, profit (money in and out by category), tax (collected and paid), sales (what each customer brought) or months. from and to are days; by is payment, or paper for the date on it.",
			`{"name":"profit","from":"2026-01-01","to":"2026-12-31","by":"payment"}`, true, s.report),
		command("forecast", "The cash of the coming weeks, from the balances, the open papers, how late each customer usually pays, and what repeats. changes is a what-if: it changes nothing. flow is in or out, every is once, week, month, quarter or year.",
			`{"weeks":13,"changes":[{"name":"New printer","flow":"out","amount":280000,"on":"2027-03-01","every":"month","until":""}]}`, true, s.forecast),
	}
}

type reportInput struct {
	Name string `json:"name"`
	From string `json:"from"`
	To   string `json:"to"`
	By   string `json:"by"`
}

func (s *Service) report(ctx context.Context, tx *shared.Tx, in reportInput) (any, error) {
	in.From, in.To, in.By = cmp.Or(in.From, s.today()[:4]+"-01-01"), cmp.Or(in.To, s.today()), cmp.Or(in.By, "payment")
	if err := cmp.Or(day(in.From), day(in.To)); err != nil {
		return nil, err
	}
	if in.By != "payment" && in.By != "paper" {
		return nil, shared.Refuse("by is payment, or paper")
	}
	switch in.Name {
	case "open":
		return s.openPapers(ctx, tx)
	case "balances":
		return s.balances(ctx, tx)
	case "profit", "months":
		return s.profit(ctx, tx, in)
	case "tax":
		return s.taxes(ctx, tx, in)
	case "sales":
		return s.sales(ctx, tx, in)
	}
	return nil, shared.Refuse("there is no report %q. There are open, balances, profit, months, tax and sales", in.Name)
}

// Owed is an open paper in a report.
type Owed struct {
	ID        string `json:"id"`
	Kind      string `json:"kind"`
	Number    string `json:"number,omitempty"`
	Party     string `json:"party,omitempty"`
	Name      string `json:"name,omitempty"`
	Due       string `json:"due,omitempty"`
	Open      Amount `json:"open"`
	Late      int    `json:"late"` // Days. Below 0 it is not due yet.
	Reminders int    `json:"reminders,omitempty"`
	Reminded  string `json:"remindedOn,omitempty"`
}

// Ages are sums by how late something is.
type Ages struct {
	Currency string `json:"currency"`
	NotDue   int64  `json:"notDue"`
	To30     int64  `json:"to30"`
	To60     int64  `json:"to60"`
	Over60   int64  `json:"over60"`
	All      int64  `json:"all"`
}

func add(ages []Ages, o Owed) []Ages {
	at := slices.IndexFunc(ages, func(a Ages) bool { return a.Currency == o.Open.Currency })
	if at < 0 {
		at, ages = len(ages), append(ages, Ages{Currency: o.Open.Currency})
	}
	a := &ages[at]
	a.All += o.Open.Amount
	switch {
	case o.Late <= 0:
		a.NotDue += o.Open.Amount
	case o.Late <= 30:
		a.To30 += o.Open.Amount
	case o.Late <= 60:
		a.To60 += o.Open.Amount
	default:
		a.Over60 += o.Open.Amount
	}
	return ages
}

func readPapers(ctx context.Context, tx *shared.Tx, where map[string]any) ([]Paper, error) {
	records, err := tx.All(ctx, "papers", where)
	if err != nil {
		return nil, err
	}
	all := make([]Paper, len(records))
	for i, r := range records {
		if err := r.Read(&all[i]); err != nil {
			return nil, err
		}
		all[i].ID = r.ID
	}
	return all, nil
}

func (s *Service) openPapers(ctx context.Context, tx *shared.Tx) (any, error) {
	papers, err := readPapers(ctx, tx, map[string]any{"state": map[string]any{"in": []any{"open", "part"}}})
	if err != nil {
		return nil, err
	}
	var in, out []Owed
	var inAges, outAges []Ages
	for _, p := range papers {
		if p.cents(p.Open) == 0 || !slices.Contains([]string{"invoice", "credit", "bill", "receipt"}, p.Kind) {
			continue
		}
		o := Owed{ID: p.ID, Kind: p.Kind, Number: p.Number, Party: p.Party, Name: p.PartyName, Due: cmp.Or(p.Due, p.Issued), Open: *p.Open, Reminders: len(p.Reminders)}
		o.Late = daysBetween(o.Due, s.today())
		if n := len(p.Reminders); n > 0 {
			o.Reminded = p.Reminders[n-1].On
		}
		if p.Kind == "invoice" {
			in, inAges = append(in, o), add(inAges, o)
		} else {
			out, outAges = append(out, o), add(outAges, o)
		}
	}
	order := func(a, b Owed) int { return cmp.Or(cmp.Compare(b.Late, a.Late), cmp.Compare(a.ID, b.ID)) }
	slices.SortFunc(in, order)
	slices.SortFunc(out, order)
	return map[string]any{"fromCustomers": in, "fromCustomersByAge": inAges, "toPay": out, "toPayByAge": outAges}, nil
}

// Balance of an account today, as the books have it.
type Balance struct {
	Account
	Books Amount `json:"books"`
	// Newest line, so that everybody sees how old this is.
	Until string `json:"until,omitempty"`
}

func (s *Service) balances(ctx context.Context, tx *shared.Tx) (any, error) {
	all, sums, err := s.standing(ctx, tx)
	return map[string]any{"accounts": all, "together": sums}, err
}

func (s *Service) standing(ctx context.Context, tx *shared.Tx) ([]Balance, map[string]int64, error) {
	records, err := tx.All(ctx, "accounts", nil)
	if err != nil {
		return nil, nil, err
	}
	lines, err := movements(ctx, tx, nil)
	if err != nil {
		return nil, nil, err
	}
	all, sums := []Balance{}, map[string]int64{}
	for _, r := range records {
		b := Balance{}
		if err := r.Read(&b.Account); err != nil {
			return nil, nil, err
		}
		b.ID, b.Books.Currency = r.ID, strings.ToUpper(b.Currency)
		if b.Archived {
			continue
		}
		if b.Opening != nil {
			b.Books.Amount = b.Opening.Amount
		}
		for _, m := range lines {
			if m.Account == r.ID {
				b.Books.Amount += m.Amount.Amount
				b.Until = max(b.Until, m.Day)
			}
		}
		all = append(all, b)
		if !b.Private && b.Kind != "loan" {
			sums[b.Books.Currency] += b.Books.Amount
		}
	}
	slices.SortFunc(all, func(a, b Balance) int { return strings.Compare(a.Name, b.Name) })
	return all, sums, nil
}

// Profit is money in and out without tax. It is no tax return.
type Profit struct {
	From string `json:"from"`
	To   string `json:"to"`
	By   string `json:"by"`
	// Currencies: the main one also has what was in others and has a rate.
	Currencies map[string]*ProfitIn `json:"currencies"`
	// Unsorted lines are in no sum.
	Unsorted int `json:"unsorted"`
}

type ProfitIn struct {
	Income     Amount        `json:"income"`
	Costs      Amount        `json:"costs"`
	Profit     Amount        `json:"profit"`
	Categories []CategorySum `json:"categories"`
	Months     []MonthSum    `json:"months"`
	// Beside are loans, own money and taxes: they move cash and are no income or cost.
	Beside []CategorySum `json:"beside,omitempty"`
}

type CategorySum struct {
	Category string `json:"category"`
	Name     string `json:"name"`
	Kind     string `json:"kind"`
	Net      Amount `json:"net"`
}

type MonthSum struct {
	Month  string `json:"month"`
	Income int64  `json:"income"`
	Costs  int64  `json:"costs"`
	Profit int64  `json:"profit"`
}

// part is an amount that belongs to one category and one tax rate. In is positive.
type part struct {
	day, category string
	gross, tax    int64
	currency      string
	rate          float64
	kind          string // Of the tax.
	in            bool   // Tax that was collected, and not paid.
}

func share(whole, of, all int64) int64 {
	if all == 0 {
		return 0
	}
	return int64(math.Round(float64(whole) * float64(of) / float64(all)))
}

// parts takes the lines or the papers apart. Both reports are made of them, so they agree.
func (s *Service) parts(ctx context.Context, tx *shared.Tx, in reportInput) ([]part, int, error) {
	b, err := business(ctx, tx)
	if err != nil {
		return nil, 0, err
	}
	categories, err := s.categories(ctx, tx)
	if err != nil {
		return nil, 0, err
	}
	var all []part
	// split adds what is paid of a paper, by its tax rates.
	split := func(p Paper, on, category string, amount int64, sign int64) {
		category = cmp.Or(p.Category, category)
		if category == "" && (p.Kind == "invoice" || p.Kind == "credit") {
			category = "sales"
		}
		one := part{day: on, category: category, currency: p.Currency, in: p.Kind == "invoice" || p.Kind == "credit"}
		left := amount
		for i, t := range p.Taxes {
			r := one
			r.rate, r.kind = t.Rate, t.Kind
			r.gross, r.tax = share(amount, t.Base.Amount+t.Amount.Amount, p.cents(p.Gross)), share(amount, t.Amount.Amount, p.cents(p.Gross))
			if i == len(p.Taxes)-1 {
				r.gross = left // Without a cent lost to rounding.
			}
			left -= r.gross
			r.gross, r.tax = r.gross*sign, r.tax*sign
			all = append(all, r)
		}
		if len(p.Taxes) == 0 {
			one.gross, one.tax = amount*sign, share(amount, p.cents(p.Tax), p.cents(p.Gross))*sign
			if n := p.cents(p.Net); n > 0 && p.cents(p.Tax) > 0 {
				one.rate = math.Round(float64(p.cents(p.Tax)) / float64(n) * 100)
			}
			all = append(all, one)
		}
	}
	sign := func(p Paper) int64 {
		if p.Kind == "invoice" {
			return 1
		}
		return -1
	}
	if in.By == "paper" {
		papers, err := readPapers(ctx, tx, map[string]any{"issued": map[string]any{"gte": in.From, "lte": in.To}, "kind": map[string]any{"in": []any{"invoice", "credit", "bill", "receipt"}}})
		if err != nil {
			return nil, 0, err
		}
		for _, p := range papers {
			if p.Gross != nil {
				split(p, p.Issued, p.Category, p.cents(p.Gross), sign(p))
			}
		}
	}
	private := map[string]bool{}
	accounts, err := tx.All(ctx, "accounts", map[string]any{"private": true})
	if err != nil {
		return nil, 0, err
	}
	for _, r := range accounts {
		private[r.ID] = true
	}
	lines, err := movements(ctx, tx, map[string]any{"day": map[string]any{"gte": in.From, "lte": in.To}})
	if err != nil {
		return nil, 0, err
	}
	unsorted := 0
	for _, m := range lines {
		if private[m.Account] || m.State == "left-out" || m.Transfer != "" || categories[m.Category].Kind == "transfer" {
			continue
		}
		left := m.Amount.Amount
		for _, match := range m.Matches {
			p, err := paper(ctx, tx, match.Paper)
			if err != nil {
				continue
			}
			paid := match.Amount.Amount
			if match.Amount.Currency != m.Amount.Currency { // The line is what it really was.
				p = p.in(m.Amount.Currency)
				paid = abs(m.Amount.Amount)
			}
			direction := int64(1)
			if m.Amount.Amount < 0 {
				direction = -1
			}
			if in.By == "payment" {
				split(p, m.Day, m.Category, paid, direction)
			}
			left -= paid * direction
		}
		if left == 0 {
			continue
		}
		if m.State == "question" || m.Category == "" {
			unsorted++
			continue
		}
		c := categories[m.Category]
		one := part{day: m.Day, category: m.Category, currency: m.Amount.Currency, gross: left, in: c.Kind == "income"}
		if c.TaxRate != nil && *c.TaxRate > 0 && (c.Kind == "income" || c.Kind == "cost") && !b.SmallBusiness {
			one.rate = *c.TaxRate
			one.tax = int64(math.Round(float64(left) * one.rate / (100 + one.rate)))
		}
		if m.Rate > 0 && b.Currency != "" && m.Amount.Currency != b.Currency {
			one.gross, one.tax, one.currency = exchange(one.gross, m.Amount.Currency, b.Currency, m.Rate), exchange(one.tax, m.Amount.Currency, b.Currency, m.Rate), b.Currency
		}
		all = append(all, one)
	}
	// Payments without a bank line.
	if in.By == "payment" {
		papers, err := readPapers(ctx, tx, map[string]any{"payments": map[string]any{"set": true}})
		if err != nil {
			return nil, 0, err
		}
		for _, p := range papers {
			for _, payment := range p.Payments {
				if payment.Movement == "" && payment.On >= in.From && payment.On <= in.To {
					split(p, payment.On, p.Category, payment.Amount.Amount, sign(p))
				}
			}
		}
	}
	if b.SmallBusiness { // No tax is taken off: what was paid is the cost.
		for i := range all {
			all[i].tax, all[i].rate = 0, 0
		}
	}
	return all, unsorted, nil
}

// in gives the paper in another currency, for its proportions only.
func (p Paper) in(currency string) Paper { p.Currency = currency; return p }

// exchange changes cents of one currency into those of another.
func exchange(cents int64, from, to string, rate float64) int64 {
	return int64(math.Round(float64(cents) * rate * math.Pow10(currency.Digits(to)-currency.Digits(from))))
}

func (s *Service) profit(ctx context.Context, tx *shared.Tx, in reportInput) (Profit, error) {
	done := Profit{From: in.From, To: in.To, By: in.By, Currencies: map[string]*ProfitIn{}}
	parts, unsorted, err := s.parts(ctx, tx, in)
	if err != nil {
		return done, err
	}
	categories, err := s.categories(ctx, tx)
	if err != nil {
		return done, err
	}
	done.Unsorted = unsorted
	for _, one := range parts {
		is := done.Currencies[one.currency]
		if is == nil {
			is = &ProfitIn{Income: Amount{0, one.currency}, Costs: Amount{0, one.currency}, Profit: Amount{0, one.currency}, Categories: []CategorySum{}, Months: monthsBetween(in.From, in.To)}
			done.Currencies[one.currency] = is
		}
		c, net := categories[one.category], one.gross-one.tax
		if c.Kind == "" { // A bill that has no category yet, or sales without the list of categories.
			if c.Kind = "cost"; one.in {
				c.Kind, c.Name = "income", cmp.Or(c.Name, "Sales")
			}
		}
		list := &is.Categories
		switch c.Kind {
		case "income", "cost", "wages":
			at := slices.IndexFunc(is.Months, func(m MonthSum) bool { return m.Month == one.day[:7] })
			if c.Kind == "income" {
				is.Income.Amount += net
				is.Months[at].Income += net
			} else {
				is.Costs.Amount -= net
				is.Months[at].Costs -= net
			}
			is.Profit.Amount += net
			is.Months[at].Profit += net
		default:
			list = &is.Beside
		}
		at := slices.IndexFunc(*list, func(sum CategorySum) bool { return sum.Category == one.category && sum.Kind == c.Kind })
		if at < 0 {
			at, *list = len(*list), append(*list, CategorySum{one.category, c.Name, c.Kind, Amount{0, one.currency}})
		}
		(*list)[at].Net.Amount += net
	}
	for _, is := range done.Currencies {
		for _, list := range [][]CategorySum{is.Categories, is.Beside} {
			slices.SortFunc(list, func(a, b CategorySum) int {
				return cmp.Or(cmp.Compare(abs(b.Net.Amount), abs(a.Net.Amount)), strings.Compare(a.Category, b.Category))
			})
		}
	}
	return done, nil
}

func monthsBetween(from, to string) []MonthSum {
	all := []MonthSum{}
	at, _ := time.Parse("2006-01", from[:7])
	for ; at.Format("2006-01") <= to[:7] && len(all) < 240; at = at.AddDate(0, 1, 0) {
		all = append(all, MonthSum{Month: at.Format("2006-01")})
	}
	return all
}

// Taxes are what was collected for the state and what was paid to others, by rate.
type Taxes struct {
	From  string    `json:"from"`
	To    string    `json:"to"`
	By    string    `json:"by"`
	Rates []TaxRate `json:"rates"`
	Note  string    `json:"note"`
}

type TaxRate struct {
	Rate      float64 `json:"rate"`
	Kind      string  `json:"kind,omitempty"`
	Sales     Amount  `json:"sales"` // Without tax.
	Collected Amount  `json:"collected"`
	Costs     Amount  `json:"costs"`
	Paid      Amount  `json:"paid"`
	Left      Amount  `json:"left"` // Collected minus paid.
}

func (s *Service) taxes(ctx context.Context, tx *shared.Tx, in reportInput) (Taxes, error) {
	done := Taxes{From: in.From, To: in.To, By: in.By, Rates: []TaxRate{}, Note: "Added up from the books. What of it can be claimed, and when, is for the accountant."}
	parts, _, err := s.parts(ctx, tx, in)
	if err != nil {
		return done, err
	}
	categories, err := s.categories(ctx, tx)
	if err != nil {
		return done, err
	}
	for _, one := range parts {
		if kind := categories[one.category].Kind; kind != "" && kind != "income" && kind != "cost" {
			continue
		}
		kind := one.kind
		if kind == "standard" || kind == "reduced" || one.rate > 0 {
			kind = ""
		}
		at := slices.IndexFunc(done.Rates, func(t TaxRate) bool {
			return t.Rate == one.rate && t.Kind == kind && t.Sales.Currency == one.currency
		})
		if at < 0 {
			none := Amount{0, one.currency}
			at, done.Rates = len(done.Rates), append(done.Rates, TaxRate{one.rate, kind, none, none, none, none, none})
		}
		t := &done.Rates[at]
		if one.in {
			t.Sales.Amount += one.gross - one.tax
			t.Collected.Amount += one.tax
		} else {
			t.Costs.Amount -= one.gross - one.tax
			t.Paid.Amount -= one.tax
		}
		t.Left.Amount += one.tax
	}
	slices.SortFunc(done.Rates, func(a, b TaxRate) int {
		return cmp.Or(strings.Compare(a.Sales.Currency, b.Sales.Currency), cmp.Compare(b.Rate, a.Rate), strings.Compare(a.Kind, b.Kind))
	})
	return done, nil
}

// Customer in the report of sales.
type Customer struct {
	Party    string `json:"party,omitempty"`
	Name     string `json:"name"`
	Net      Amount `json:"net"`
	Invoices int    `json:"invoices"`
	// PaysAfter is how many days after the due date they usually pay. Nil is unknown.
	PaysAfter *int `json:"paysAfter,omitempty"`
}

func (s *Service) sales(ctx context.Context, tx *shared.Tx, in reportInput) (any, error) {
	papers, err := readPapers(ctx, tx, map[string]any{"kind": map[string]any{"in": []any{"invoice", "credit"}}, "issued": map[string]any{"set": true}})
	if err != nil {
		return nil, err
	}
	habit, _ := habits(papers)
	all, months, total := []Customer{}, map[string][]MonthSum{}, map[string]int64{}
	for _, p := range papers {
		if p.Issued < in.From || p.Issued > in.To {
			continue
		}
		net := p.cents(p.Net)
		if p.Kind == "credit" {
			net = -net
		}
		at := slices.IndexFunc(all, func(c Customer) bool {
			return c.Net.Currency == p.Currency && (c.Party != "" && c.Party == p.Party || c.Party == p.Party && c.Name == p.PartyName)
		})
		if at < 0 {
			at, all = len(all), append(all, Customer{Party: p.Party, Name: p.PartyName, Net: Amount{0, p.Currency}})
			if days, known := habit[p.Party]; known && p.Party != "" {
				all[at].PaysAfter = &days
			}
		}
		all[at].Net.Amount += net
		if p.Kind == "invoice" {
			all[at].Invoices++
		}
		if months[p.Currency] == nil {
			months[p.Currency] = monthsBetween(in.From, in.To)
		}
		for i := range months[p.Currency] {
			if months[p.Currency][i].Month == p.Issued[:7] {
				months[p.Currency][i].Income += net
			}
		}
		total[p.Currency] += net
	}
	slices.SortFunc(all, func(a, b Customer) int {
		return cmp.Or(cmp.Compare(b.Net.Amount, a.Net.Amount), strings.Compare(a.Name, b.Name))
	})
	return map[string]any{"customers": all, "months": months, "together": total}, nil
}

// habits are how many days after the due date each customer usually pays, and all together: the
// middle one of the last ten.
func habits(papers []Paper) (map[string]int, int) {
	late, everybody := map[string][]Paper{}, []Paper{}
	for _, p := range papers {
		if p.Kind == "invoice" && p.State == "paid" && p.Due != "" && p.PaidOn != "" {
			late[p.Party], everybody = append(late[p.Party], p), append(everybody, p)
		}
	}
	middle := func(papers []Paper) int {
		if len(papers) == 0 {
			return 0
		}
		slices.SortFunc(papers, func(a, b Paper) int { return cmp.Or(strings.Compare(b.PaidOn, a.PaidOn), strings.Compare(a.ID, b.ID)) })
		var days []int
		for _, p := range papers[:min(len(papers), 10)] {
			days = append(days, daysBetween(p.Due, p.PaidOn))
		}
		slices.Sort(days)
		return days[len(days)/2]
	}
	usual := map[string]int{}
	for party, papers := range late {
		usual[party] = middle(papers)
	}
	return usual, middle(everybody)
}
