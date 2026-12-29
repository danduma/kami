package importer

import (
	"bufio"
	"io"
	"mime/quotedprintable"
	"regexp"
	"slices"
	"strings"
)

// Contact of an address book.
type Contact struct {
	Name     string   `json:"name"`
	Firm     string   `json:"firm,omitempty"`
	JobTitle string   `json:"jobTitle,omitempty"`
	Email    []string `json:"email,omitempty"`
	Phone    []string `json:"phone,omitempty"`
	Website  string   `json:"website,omitempty"`
	Street   string   `json:"street,omitempty"`
	Postcode string   `json:"postcode,omitempty"`
	City     string   `json:"city,omitempty"`
	Region   string   `json:"region,omitempty"`
	Country  string   `json:"country,omitempty"`
	TaxID    string   `json:"taxId,omitempty"`
	Note     string   `json:"note,omitempty"`
	Tags     []string `json:"tags,omitempty"`
}

var contactWords = map[string][]string{
	"name":     {"name", "full name", "display name", "kontakt", "customer name", "customer", "kunde", "kundenname", "nom", "nombre", "nome", "ansprechpartner", "contact", "氏名", "名前", "姓名", "이름"},
	"first":    {"first name", "given name", "vorname", "prénom", "firstname"},
	"last":     {"last name", "family name", "surname", "nachname", "apellidos", "nom de famille", "lastname"},
	"firm":     {"company", "company name", "organization name", "organization", "organisation", "firma", "unternehmen", "société", "entreprise", "empresa", "azienda", "会社", "会社名", "公司", "회사"},
	"jobTitle": {"job title", "title", "position", "organization title", "funktion"},
	"email":    {"email", "e-mail", "e-mail 1 - value", "email address", "e-mail address", "mail", "e-mail-adresse", "correo", "correo electrónico", "メール", "メールアドレス", "邮箱", "이메일"},
	"email2":   {"e-mail 2 - value", "e-mail 2 address", "email 2", "secondary email"},
	"phone":    {"phone", "telephone", "telefon", "phone 1 - value", "phone number", "business phone", "téléphone", "teléfono", "telefone", "電話", "電話番号", "电话", "전화번호"},
	"mobile":   {"mobile", "mobile phone", "handy", "mobil", "phone 2 - value", "cell", "手机"},
	"website":  {"website", "web", "url", "website 1 - value", "web page"},
	"street":   {"street", "address", "address 1", "address line 1", "straße", "strasse", "adresse", "billing street", "business street", "address 1 - street", "dirección", "endereço", "住所", "地址", "주소"},
	"postcode": {"postcode", "zip", "postal code", "zip code", "plz", "postleitzahl", "code postal", "código postal", "cep", "address 1 - postal code", "business postal code", "郵便番号", "邮编", "우편번호"},
	"city":     {"city", "town", "ort", "stadt", "ville", "ciudad", "cidade", "address 1 - city", "business city", "billing city", "市区町村", "城市"},
	"region":   {"state", "region", "province", "bundesland", "address 1 - region", "business state", "都道府県", "省"},
	"country":  {"country", "land", "pays", "país", "country code", "address 1 - country", "国", "国家", "국가"},
	"taxId":    {"vat id", "vat number", "tax id", "ust-id", "ust-idnr.", "ustid", "umsatzsteuer-id", "nif", "numéro de tva"},
	"note":     {"notes", "note", "notiz", "notizen", "bemerkung", "comments", "备注", "メモ"},
	"tags":     {"tags", "labels", "group membership", "gruppe", "categories"},
}

// ContactColumns proposes which column is what, as name → heading.
func (s Sheet) ContactColumns() map[string]string {
	found := map[string]string{}
	for what, words := range contactWords {
		for _, word := range words {
			at := slices.IndexFunc(s.Headings, func(h string) bool { return strings.EqualFold(strings.TrimSpace(h), word) })
			if at >= 0 {
				found[what] = s.Headings[at]
				break
			}
		}
	}
	return found
}

// Contacts reads a table with these columns.
func (s Sheet) Contacts(columns map[string]string) []Contact {
	var all []Contact
	for _, row := range s.Rows {
		cell := func(what string) string {
			at := slices.Index(s.Headings, columns[what])
			if columns[what] == "" || at < 0 || at >= len(row) {
				return ""
			}
			return squeeze(row[at])
		}
		c := Contact{Name: cell("name"), Firm: cell("firm"), JobTitle: cell("jobTitle"), Website: cell("website"), Street: cell("street"), Postcode: cell("postcode"), City: cell("city"), Region: cell("region"), Country: cell("country"), TaxID: cell("taxId"), Note: cell("note"),
			Email: split(cell("email")+","+cell("email2"), ",;"), Phone: split(cell("phone")+","+cell("mobile"), ",;"), Tags: split(cell("tags"), ",;")}
		if full := squeeze(cell("first"), cell("last")); full != "" {
			c.Name = full
		}
		if c = c.tidy(); c.Name != "" {
			all = append(all, c)
		}
	}
	return all
}

func split(text, marks string) []string {
	var all []string
	for _, part := range strings.FieldsFunc(strings.ReplaceAll(text, ":::", ","), func(r rune) bool { return strings.ContainsRune(marks, r) }) {
		if part = strings.TrimSpace(part); part != "" && !strings.HasPrefix(part, "*") && !slices.Contains(all, part) {
			all = append(all, part)
		}
	}
	return all
}

// tidy never loses somebody: one without a name is called by the firm, the mail or the number.
func (c Contact) tidy() Contact {
	c.Email = slices.DeleteFunc(c.Email, func(mail string) bool { return !strings.Contains(mail, "@") })
	for _, other := range []string{c.Firm, strings.Join(c.Email[:min(len(c.Email), 1)], ""), strings.Join(c.Phone[:min(len(c.Phone), 1)], "")} {
		if c.Name == "" {
			c.Name = other
		}
	}
	return c
}

// Cards reads vCard, versions 2.1 to 4.0.
func Cards(content []byte) []Contact {
	var all []Contact
	var c *Contact
	text := regexp.MustCompile(`\n[ \t]`).ReplaceAllString(Text(content), "") // A long line goes on in the next.
	rows := bufio.NewScanner(strings.NewReader(regexp.MustCompile(`=\n`).ReplaceAllString(text, "")))
	rows.Buffer(nil, 32<<20) // A photo is one line.
	unescape := strings.NewReplacer(`\,`, ",", `\;`, ";", `\n`, " ", `\N`, " ", `\\`, `\`)
	for rows.Scan() {
		head, value, both := strings.Cut(rows.Text(), ":")
		if !both {
			continue
		}
		options := strings.Split(strings.ToUpper(head), ";")
		name := options[0]
		if _, after, grouped := strings.Cut(name, "."); grouped {
			name = after
		}
		if slices.ContainsFunc(options[1:], func(o string) bool { return strings.Contains(o, "QUOTED-PRINTABLE") }) {
			if plain, err := io.ReadAll(quotedprintable.NewReader(strings.NewReader(value))); err == nil {
				value = Text(plain)
			}
		}
		parts := regexp.MustCompile(`(?:[^;\\]|\\.)*`).FindAllString(value, -1) // Split at ; but not at \;
		for i := range parts {
			parts[i] = squeeze(unescape.Replace(parts[i]))
		}
		part := func(i int) string {
			if i < len(parts) {
				return parts[i]
			}
			return ""
		}
		value = squeeze(unescape.Replace(value))
		switch {
		case name == "BEGIN" && strings.EqualFold(value, "VCARD"):
			c = &Contact{}
		case c == nil:
		case name == "END":
			if *c = c.tidy(); c.Name != "" {
				all = append(all, *c)
			}
			c = nil
		case name == "FN":
			c.Name = value
		case name == "N" && c.Name == "":
			c.Name = squeeze(part(1), part(2), part(0))
		case name == "ORG":
			c.Firm = part(0)
		case name == "TITLE":
			c.JobTitle = value
		case name == "EMAIL" && value != "":
			c.Email = append(c.Email, value)
		case name == "TEL" && value != "":
			c.Phone = append(c.Phone, strings.TrimPrefix(value, "tel:"))
		case name == "URL" && c.Website == "":
			c.Website = value
		case name == "ADR" && c.City == "":
			c.Street, c.City, c.Region, c.Postcode, c.Country = part(2), part(3), part(4), part(5), part(6)
		case name == "NOTE":
			c.Note = value
		case name == "CATEGORIES":
			c.Tags = split(value, ",")
		}
	}
	return all
}
