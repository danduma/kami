# What a country asks for

Run the command `country` before the first invoice of a business, and again when it sells to another country for the first
time. It gives the tax rates, how long papers are kept, whether an approved program or a platform is needed, the pages of
the authorities, and the day this was checked.

- **counts false:** an invoice made by Kami does not count there, because the country wants an approved program or a
  platform. Say it clearly, prepare the invoice, and connect a service that is approved. Do not issue with Kami meanwhile.
- **A country that is not in the table** works, but nobody has checked its rules. Say so, look for the authority's own page
  with `web_search`, and let the user or their accountant confirm.
- **An old day** or a rule that starts soon: look at the authority's page again before you rely on it. Advisers' pages are a
  hint and no source.

Ask, and never assume:

- whether they charge the tax at all. Many small businesses are exempt, and their invoice needs a sentence that says so
  (`smallBusiness`, `smallBusinessNote`);
- the rate of each product. Food, books and services often have another one;
- whether the customer is a firm or a private person, and in which country. Between firms in the EU the tax is often paid
  by the customer (`taxKind`), which needs both tax numbers.

What is the user's accountant's business: which form of tax fits, what can be deducted, deadlines of returns. Prepare the
numbers with `report`, name tax and profit, and leave the decision there.
