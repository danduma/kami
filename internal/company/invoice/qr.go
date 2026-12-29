package invoice

import (
	"cmp"
	"fmt"
	"regexp"
	"strings"

	"rsc.io/qr"
)

var iban = regexp.MustCompile(`^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$`)

// paymentCode is the code that banking apps in the euro area read (EPC069-12). Elsewhere
// there is none, because other countries have codes of their own.
func paymentCode(d Document, open int64) string {
	number := compact(d.Bank.IBAN)
	if d.Currency != "EUR" || open <= 0 || open > 99999999999 || !iban.MatchString(number) {
		return ""
	}
	name := []rune(cmp.Or(d.Bank.Holder, d.Seller.Name))
	payload := strings.Join([]string{"BCD", "002", "1", "SCT", compact(d.Bank.BIC), string(name[:min(len(name), 70)]), number,
		fmt.Sprintf("EUR%d.%02d", open/100, open%100), "", "", d.Number}, "\n")
	code, err := qr.Encode(payload, qr.M)
	if err != nil {
		return ""
	}
	var path strings.Builder
	for y := range code.Size {
		for x := range code.Size {
			if code.Black(x, y) {
				fmt.Fprintf(&path, "M%d %dh1v1h-1z", x, y)
			}
		}
	}
	return fmt.Sprintf(`<svg viewBox="0 0 %d %d" role="img" aria-label="QR" shape-rendering="crispEdges"><path d="%s"/></svg>`, code.Size, code.Size, path.String())
}
