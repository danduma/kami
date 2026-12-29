package httpapi

// ClientAppHeader says which of Kami's apps a request comes from. They have pages of their own, so
// Kami has to know which one the owner is looking at.
const ClientAppHeader = "X-Client-App"

// ClientApp is the app, or nothing for a client that does not say it or is none of Kami's.
func ClientApp(value string) string {
	switch value {
	case "browser", "computer", "phone":
		return value
	}
	return ""
}
