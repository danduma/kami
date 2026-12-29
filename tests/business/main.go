// Command business is an invented print shop for the browser tests of the Apps of a business. It
// serves the real shared database with the real commands, and the pages that build/apps/ready.mjs
// built. It prints its address.
//
//	go run ./tests/business <folder of the built Apps> [empty]
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"kami/harness/clock"
	"kami/internal/company"
	"kami/internal/shared"
)

type shop struct {
	store    *shared.Store
	service  *company.Service
	database *shared.Database
	pages    string
	written  int
}

func main() {
	folder, err := os.MkdirTemp("", "kami-business-")
	if err != nil {
		log.Fatal(err)
	}
	defer os.RemoveAll(folder)
	store := shared.New(folder)
	s := &shop{store: store, service: company.New(store), pages: os.Args[1]}
	s.service.Zone = func() *time.Location { return time.Local }
	s.service.Print = func(context.Context, string) ([]byte, error) { return []byte("%PDF-1.4 invented"), nil }
	s.service.Send = func(_ context.Context, _ *shared.Database, _ shared.Author, l company.Letter) (string, error) {
		about, err := json.Marshal(l.About)
		if err == nil { // The owner's button, at once.
			err = s.service.Sent(context.Background(), about, l.To, l.Text)
		}
		return "sent to " + l.To, err
	}
	if s.database, err = s.service.Make(context.Background()); err != nil {
		log.Fatal(err)
	}
	if len(os.Args) < 3 {
		if err := s.fill(); err != nil {
			log.Fatal(err)
		}
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/data/{app}/{path...}", s.data)
	mux.Handle("/apps/", http.StripPrefix("/apps/", http.FileServer(http.Dir(s.pages))))
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println("http://" + listener.Addr().String())
	log.Fatal(http.Serve(listener, mux))
}

// data gives an App exactly what its kami.json asks for.
func (s *shop) data(w http.ResponseWriter, r *http.Request) {
	raw, err := os.ReadFile(filepath.Join(s.pages, filepath.Base(r.PathValue("app")), "kami.json"))
	if err != nil {
		http.Error(w, err.Error(), http.StatusNotFound)
		return
	}
	var about struct {
		Name   string
		Shared map[string]shared.Access
	}
	if err := json.Unmarshal(raw, &about); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	access := about.Shared[company.Name]
	access.Author = shared.Author{Kind: "app", Name: about.Name}
	s.store.Serve(w, r, company.Name, r.PathValue("path"), access)
}

func day(from int) string { return clock.Now().AddDate(0, 0, from).Format(time.DateOnly) }
func at(from int) string  { return clock.Now().AddDate(0, 0, from).UTC().Format(time.RFC3339) }

func (s *shop) put(collection, id string, value map[string]any) error {
	raw, err := json.Marshal(value)
	if err != nil {
		return err
	}
	s.written++
	_, err = s.database.Write(context.Background(), shared.Author{Kind: "owner"}, []shared.Mutation{{ChangeID: fmt.Sprint("fill-", s.written), Operation: "put", Collection: collection, ID: id, Value: raw}})
	if err != nil {
		return fmt.Errorf("%s %s: %w", collection, id, err)
	}
	return nil
}

func (s *shop) run(command string, input map[string]any) (map[string]any, error) {
	raw, err := json.Marshal(input)
	if err != nil {
		return nil, err
	}
	out, err := s.database.Run(context.Background(), shared.Author{Kind: "owner"}, "", command, raw)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", command, err)
	}
	var done map[string]any
	return done, json.Unmarshal(out, &done)
}

type fields = map[string]any

func euro(cents int) fields { return fields{"amount": cents, "currency": "EUR"} }

func (s *shop) fill() error {
	var failed error
	put := func(collection, id string, value fields) {
		if failed == nil {
			failed = s.put(collection, id, value)
		}
	}
	run := func(command string, input fields) fields {
		if failed != nil {
			return fields{}
		}
		var out fields
		out, failed = s.run(command, input)
		return out
	}
	put("business", "main", fields{"name": "Tinta Print", "legalName": "Tinta Print Ann Berg", "country": "DE", "currency": "EUR", "language": "de", "paymentDays": 14, "taxRate": 19, "taxId": "DE136695976", "email": "hello@tinta.test", "phone": "+49 40 1234567", "person": "Ann Berg", "iban": "DE89370400440532013000", "invoiceNumbers": "2026-0141", "address": fields{"street": "Hafenweg 3", "postcode": "20095", "city": "Hamburg", "country": "DE"}, "minimumCash": euro(300000)})
	for _, area := range []string{"customers", "invoices", "money", "support", "marketing", "company"} {
		run("area.set", fields{"id": area, "home": "kami"})
	}
	put("parties", "korn", fields{"name": "Bakery Korn", "legalName": "Bäckerei Korn GmbH", "kind": "firm", "roles": []string{"customer"}, "email": []string{"office@korn.test"}, "phone": []string{"+49 40 555 0101"}, "note": "Prefers to be called before ten. Prints menus for three shops.", "news": "yes", "newsAt": at(-90), "newsHow": "Asked by mail", "address": fields{"street": "Marktplatz 1", "postcode": "20097", "city": "Hamburg", "country": "DE"}})
	put("parties", "nora", fields{"name": "Nora Example", "kind": "person", "firm": "korn", "jobTitle": "Shop manager", "email": []string{"nora@korn.test"}, "roles": []string{"customer"}})
	put("parties", "school", fields{"name": "Hafen School", "kind": "firm", "roles": []string{"customer"}, "email": []string{"office@hafen-school.test"}, "address": fields{"street": "Schulweg 9", "postcode": "20359", "city": "Hamburg", "country": "DE"}})
	put("parties", "leo", fields{"name": "Leo Invented", "kind": "person", "roles": []string{"lead"}, "email": []string{"leo@example.test"}, "source": "Website", "news": "yes"})
	put("parties", "leo2", fields{"name": "Leo Invented", "kind": "person", "roles": []string{"lead"}, "phone": []string{"+49 171 5550102"}})
	put("parties", "mill", fields{"name": "Paper Mill Nord", "kind": "firm", "roles": []string{"supplier"}, "email": []string{"billing@mill.test"}, "iban": "DE75512108001245126199"})
	put("parties", "rent", fields{"name": "Harbour Estates", "kind": "firm", "roles": []string{"supplier"}})
	put("items", "cards", fields{"name": "Business cards", "kind": "product", "unit": "box", "price": euro(4900), "tax": 19})
	put("items", "menu", fields{"name": "Menu, A4 folded", "kind": "product", "unit": "piece", "price": euro(240), "tax": 7})
	for id, value := range map[string]fields{"sales": {"name": "Sales", "kind": "income", "taxRate": 19}, "material": {"name": "Paper and ink", "kind": "cost", "taxRate": 19, "receipt": true}, "rent": {"name": "Rent", "kind": "cost"}, "wages": {"name": "Wages", "kind": "wages"}, "phone": {"name": "Phone and internet", "kind": "cost", "taxRate": 19}, "fuel": {"name": "Car", "kind": "cost", "taxRate": 19, "receipt": true}, "own": {"name": "Own money", "kind": "own"}, "transfer": {"name": "Transfer", "kind": "transfer"}} {
		put("categories", id, value)
	}
	put("accounts", "bank", fields{"name": "Business account", "kind": "bank", "currency": "EUR", "iban": "DE89370400440532013000", "opening": euro(612000), "openedOn": day(-120)})
	put("accounts", "till", fields{"name": "Till", "kind": "cash", "currency": "EUR", "opening": euro(20000), "openedOn": day(-120)})

	put("deals", "spring", fields{"title": "Menus for the spring", "party": "korn", "stage": "offer", "worth": euro(48000), "nextStep": "Call about the paper", "nextOn": day(-1)})
	put("deals", "yearbook", fields{"title": "Yearbook, 400 copies", "party": "school", "stage": "talking", "worth": euro(310000), "nextStep": "Send three paper samples", "nextOn": day(2)})
	put("deals", "leocards", fields{"title": "Cards for a new studio", "party": "leo", "stage": "new", "worth": euro(14700)})
	put("deals", "flyers", fields{"title": "Flyers for the summer party", "party": "school", "stage": "won", "worth": euro(26000), "closedOn": day(-40)})
	put("touches", "t1", fields{"kind": "call", "at": at(-6), "party": "korn", "title": "Wants thicker paper than last year", "text": "Asked whether we can deliver to all three shops.", "direction": "in"})
	put("touches", "t2", fields{"kind": "mail", "at": at(-20), "party": "korn", "title": "Sent the colour samples", "direction": "out"})

	issue := func(party string, issued, due int, lines ...fields) string {
		made := run("paper.save", fields{"kind": "invoice", "party": party, "lines": lines, "delivered": day(issued), "due": day(due)})
		id, _ := made["id"].(string)
		run("paper.issue", fields{"id": id, "date": day(issued)})
		return id
	}
	late := issue("korn", -45, -31, fields{"item": "menu", "quantity": 200})
	issue("school", -20, -6, fields{"text": "Posters, A2", "quantity": 40, "unit": "piece", "price": euro(850)}, fields{"text": "Delivery", "price": euro(1500)})
	issue("korn", -5, 9, fields{"item": "cards", "quantity": 4})
	paid := issue("school", -70, -56, fields{"text": "Flyers, A5", "quantity": 1000, "per": 100, "unit": "piece", "price": euro(2600)})
	_, _ = late, paid
	quote := run("paper.save", fields{"kind": "quote", "party": "korn", "title": "Menus for the spring", "lines": []fields{{"item": "menu", "quantity": 200}}})
	run("paper.issue", fields{"id": quote["id"], "date": day(-9)})
	put("deals", "spring", fields{"title": "Menus for the spring", "quote": quote["id"]})
	run("paper.save", fields{"kind": "invoice", "party": "leo", "lines": []fields{{"item": "cards", "quantity": 3}}})
	bill := run("paper.receive", fields{"kind": "bill", "party": "mill", "number": "M-4711", "issued": day(-10), "due": day(3), "currency": "EUR", "gross": 47600, "tax": 7600, "category": "material"})
	run("paper.receive", fields{"kind": "bill", "partyName": "Unknown Sender", "number": "77", "issued": day(-2), "due": day(12), "currency": "EUR", "gross": 11900, "tax": 1900, "unsure": true})
	_ = bill
	put("commitments", "rent", fields{"name": "Workshop rent", "kind": "rent", "flow": "out", "amount": euro(95000), "every": "month", "next": day(4), "party": "rent", "category": "rent", "account": "bank"})
	put("commitments", "wages", fields{"name": "Wages", "kind": "wages", "flow": "out", "amount": euro(210000), "every": "month", "next": day(11), "category": "wages", "account": "bank"})

	var lines []fields
	line := func(from, amount int, name, text string) {
		lines = append(lines, fields{"day": day(from), "amount": amount, "name": name, "text": text})
	}
	for _, month := range []int{-92, -61, -30} {
		line(month, -95000, "Harbour Estates", "Rent workshop")
		line(month+2, -210000, "Wages", "Wages")
		line(month+5, 268000, "Card payments", "Shop sales")
		line(month+12, 194000, "Card payments", "Shop sales")
		line(month+14, -4200, "Phone Company", "Contract 551")
		line(month+16, -38000, "Paper Mill Nord", "Paper")
	}
	line(-52, 30940, "Hafen School", "Invoice 2026-0144")
	line(-3, -6420, "Shell 1177", "Card 4411")
	line(-2, -12900, "Print Fair Berlin", "Booth deposit")
	line(-1, 34000, "Bäckerei Korn GmbH", "Thank you")
	sum := 612000
	for _, l := range lines {
		sum += l["amount"].(int)
	}
	run("movement.import", fields{"account": "bank", "source": "bank.xml", "lines": lines, "balance": fields{"on": day(0), "amount": sum}})
	for name, category := range map[string]string{"Harbour Estates": "rent", "Wages": "wages", "Card payments": "sales", "Phone Company": "phone", "Paper Mill Nord": "material"} {
		page, err := s.database.List(context.Background(), "movements", shared.ListOptions{Where: fields{"name": name}})
		if err != nil {
			return err
		}
		var ids []string
		for _, r := range page.Records {
			ids = append(ids, r.ID)
		}
		run("movement.answer", fields{"ids": ids, "category": category, "learn": true})
	}

	put("cases", "late", fields{"title": "Menus came with a wrong colour", "kind": "complaint", "state": "new", "urgency": "high", "party": "korn", "sender": "nora@korn.test", "channel": "mail", "receivedAt": at(-1), "due": at(1), "draft": "Dear Nora,\n\nyou are right, the red is too dark. We print the 200 menus again and bring them on Friday.\n\nKind regards\nAnn", "messages": []fields{{"at": at(-1), "from": "them", "by": "Nora Example", "text": "The red on the menus is much darker than on the sample. We open on Saturday!"}}})
	put("cases", "size", fields{"title": "Do you print on wood?", "kind": "question", "state": "waiting", "urgency": "normal", "party": "leo", "sender": "leo@example.test", "channel": "mail", "receivedAt": at(-3), "answeredAt": at(-2), "messages": []fields{{"at": at(-3), "from": "them", "by": "Leo", "text": "Do you print on wood?"}, {"at": at(-2), "from": "us", "text": "Up to 40 by 60 centimetres. What size do you need?"}}})
	put("cases", "old", fields{"title": "Parcel arrived open", "kind": "complaint", "state": "solved", "urgency": "normal", "party": "school", "receivedAt": at(-30), "answeredAt": at(-30), "solvedAt": at(-28), "cause": "Carrier", "outcome": "Sent again", "cost": euro(3800)})
	put("campaigns", "spring", fields{"name": "Menus for the spring", "state": "running", "channels": []string{"posts", "newsletter"}, "starts": day(-6), "ends": day(20), "goal": "Ten cafés order new menus", "audience": "Cafés within 20 km", "message": "New menus in five days", "budget": euro(15000), "spent": euro(4200), "answers": 3})
	put("campaigns", "fair", fields{"name": "Print fair", "state": "planned", "channels": []string{"event"}, "starts": day(32), "ends": day(34), "budget": euro(80000)})
	put("campaigns", "winter", fields{"name": "Winter calendars", "state": "done", "channels": []string{"posts"}, "starts": day(-90), "ends": day(-50), "budget": euro(10000), "spent": euro(9100), "reached": 5200, "answers": 21, "customers": 4, "learned": "The photo of the finished calendar worked, the discount did not."})
	run("area.set", fields{"id": "stock", "home": "outside", "connection": "shopify", "connectionName": "Shopify", "link": "https://admin.shopify.test"})
	if failed != nil {
		return failed
	}
	// The products come from a shop that is connected, and a bank wants the owner to sign in again.
	s.service.Read = func(_ context.Context, connection, collection string, after int64, _ int) ([]company.Outside, error) {
		if connection != "shopify" || collection != "items" || after > 0 {
			return nil, nil
		}
		return []company.Outside{{ID: "p1", Collection: "items", Title: "Poster, A2", Link: "https://admin.shopify.test/products/p1", Changed: clock.Now().UnixNano(), Value: map[string]json.RawMessage{"name": json.RawMessage(`"Poster, A2"`), "stock": json.RawMessage(`40`)}}}, nil
	}
	for _, program := range []company.Program{{Connection: "shopify", Name: "Shopify"}, {Connection: "bank", Name: "Harbor Bank", Bank: true, Problem: "Harbor Bank wants you to sign in again"}} {
		if _, err := s.service.Mirror(context.Background(), program); err != nil {
			return err
		}
	}
	return nil
}
