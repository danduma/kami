package company

import (
	"fmt"
	"strings"
)

// Amount is whole cents of a currency, or whole yen: the smallest unit there is.
type Amount struct {
	Amount   int64  `json:"amount"`
	Currency string `json:"currency"`
}

// Digits after the point. Most currencies have two.
func digits(currency string) int {
	switch strings.ToUpper(currency) {
	case "JPY", "KRW", "VND", "CLP", "ISK", "XAF", "XOF", "XPF", "PYG", "UGX", "RWF", "KMF", "GNF", "DJF", "BIF", "VUV":
		return 0
	case "BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND":
		return 3
	}
	return 2
}

func (a Amount) String() string {
	d, n, sign := digits(a.Currency), a.Amount, ""
	if n < 0 {
		n, sign = -n, "-"
	}
	if d == 0 {
		return fmt.Sprintf("%s%d %s", sign, n, a.Currency)
	}
	unit := int64(1)
	for range d {
		unit *= 10
	}
	return fmt.Sprintf("%s%d.%0*d %s", sign, n/unit, d, n%unit, a.Currency)
}
