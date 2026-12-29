package company

import (
	"fmt"

	"kami/internal/currency"
)

// Amount is whole cents of a currency, or whole yen: the smallest unit there is.
type Amount struct {
	Amount   int64  `json:"amount"`
	Currency string `json:"currency"`
}

func (a Amount) String() string {
	d, n, sign := currency.Digits(a.Currency), a.Amount, ""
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
