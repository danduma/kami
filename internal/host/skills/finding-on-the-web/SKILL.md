---
name: finding-on-the-web
description: How to get a real answer from websites that make it hard, such as hotels, flights, rentals, prices and availability. Load it before you compare offers or look for something that can be booked or bought, and whenever a site shows nothing, an error, other dates than you asked for, or a captcha.
---

# Finding things on the web

The user wants the hotel, the flight or the price. That a website did not work is your problem and
never the answer. Go on until you have what they asked for, or until every way below is used up.

## A page that does not work has not answered

Large sites turn programs away without saying so. These mean "you were turned away" or "not loaded
yet", and never "there is nothing":

- no results in a place that surely has some, such as 0 hotels in a city;
- dates, guests or filters that jump back to other values;
- "something went wrong", "try again", an empty page, or one that keeps loading;
- 403, 429, or a page with a title and no content.

Before you believe a page, check that it shows **your** place, dates, number of people and currency.

## What to do then, in this order

1. **Wait and look again.** Result lists come seconds after the page. Close dialogs about cookies and
   signing in, scroll once, and read the text again.
2. **Go in by the address.** Put place, dates and filters into the address instead of clicking through
   a calendar. It is faster and rarely breaks. Addresses that work are below.
3. **Use the real browser.** `web_fetch` is only for pages of plain text. `agent-browser` is an ordinary
   Chromium window. Do not start a Chromium of your own, and never one with `--headless`: Booking.com
   then shows 0 hotels, and Agoda an error. If `agent-browser` itself does not start, run
   `agent-browser close --all` and try once more. If it still does not, that is a fault in Kami: go on
   with the other ways, and tell the user about it in one sentence.
4. **Get the same thing elsewhere.** The same room is on five sites, and comparison sites have the prices
   of the others. Then the hotel's or shop's own site, which is often cheapest.
5. **Search for it.** `web_search` finds the page about one hotel, product or question, also on sites that
   you cannot open. Use several searches with different words, also in the language of the place.
6. **Use what the user has.** A connected account, a mail with an offer, or their membership of the site.
7. **Let the user open the door.** A captcha or a sign-in is theirs, and it takes them ten seconds with
   **Open browser** and **Take over**. Do not try to solve or get around a captcha. Do everything
   that works without them first, and ask only if that site would really add something.

Look at several sites side by side: open each in its own tab, then read them one after the other.

## Addresses that work

Checked on 29 December 2026 with `agent-browser`. Sites change: if one fails, look at the page and correct it.

| For | Address |
| --- | --- |
| Booking.com | `https://www.booking.com/searchresults.html?ss=Lisbon&checkin=2027-05-10&checkout=2027-05-17&group_adults=1&no_rooms=1&group_children=0&selected_currency=USD&order=price`. With a gym: `&nflt=hotelfacility%3D11`. Shows the total for the whole stay |
| Agoda | `https://www.agoda.com/search?city=NUMBER&checkIn=2027-05-10&checkOut=2027-05-17&rooms=1&adults=1&children=0`. With a gym: `&hotelFacility=92`. The city's number is in the address after one search there. Shows one night before taxes and fees: choose **Total price for full stay** and the currency once under **Price display**, before you compare |
| Google Hotels | `https://www.google.com/travel/search?q=hotels with gym lisbon 10 may 2027 to 17 may 2027&hl=en&curr=USD`. Look whether it took the dates |
| Kayak, hotels | `https://www.kayak.com/hotels/Lisbon/2027-05-10/2027-05-17/1adults?sort=price_a` |
| Google Flights | `https://www.google.com/travel/flights?q=Flights from BER to LIS on 2027-05-10 one way&hl=en&curr=USD` |
| Amazon | `https://www.amazon.com/s?k=dumbbells`, or the shop of the user's country |

Asked for a human that day: Trip.com, Skyscanner, Expedia, Tripadvisor and Reddit. Begin with the
others. `web_search` often has what is written on these.

The currency on a page can be that of Kami's own place, whatever the address says. Read which one it is.

## Reading long lists

`agent-browser eval 'document.body.innerText'` gives the whole text of a page at once, with prices.
Filter and sort on the site first, so that the best ones come first, and scroll for more if the list
goes on. Put what you find into one table: name, total with taxes, what the user asked for, address.

## Look where the good offers are

The first page of one site, sorted by price, shows the cheapest and not the best. Before you call a
search done:

- **Search by what matters most to the user.** If it should be central, filter by district or sort by
  distance too. A cheap place far outside does not replace a central one.
- **Look a little above the budget,** about 15 percent. The user may want to know what that buys.
- **For a stay of weeks,** look at monthly prices: the site of the hotel or serviced apartment,
  Airbnb, which takes the monthly discount off by itself, and pages in the language of the place. Such prices
  are often a fraction of the nightly ones, and rarely can be booked at once: they need an enquiry.
- **Compare the terms too.** The same room often has a cheap price without a refund and one that can be
  cancelled. Note both.
- **Try two shorter stays** if one stretch is dear or full, when the user is open to it, and say whether it helps.
- **Use what they are entitled to:** member prices of sites where they have an account or a status. Say what it costs without.

## What to find out about each option

Open the page of every option that is worth naming, with the user's dates, and read recent reviews for
their wishes: search them for "noise", "quiet", "wifi", "gym" or whatever counts. Note:

- the exact name, the district, and how far it is from what the user wants to be near;
- for a place, its position for the map: latitude and longitude where a page or its map link states them, and the full
  address. Never estimate them. Also a photo's address, if the page shows one;
- the total with taxes and fees for the whole time, in the user's currency, and what is not in it, such as
  electricity, cleaning or a deposit;
- the room or model: size, bed, desk, or whatever else counts;
- until when it can be cancelled free of charge, when it is paid, and how many are left;
- the score with the number of reviews, and what guests say about each wish, with the date. Old reviews and the
  owner's photos are weak evidence: say so;
- its catch;
- the address that opens it with the dates, and when you looked.

Write what you could not find out as unknown. Do not leave it away.

## Before you answer

- **Enough to choose from.** For "find me a hotel", compare at least three sources, and bring three real
  options that meet the must-haves, if that many exist. One lead is a beginning, not a result.
- **Each one checked.** Confirm on its own page that it is free, the total with taxes and fees, and each must-have.
- **Totals that can be compared.** The same nights and people, taxes in, one currency.
- **Nothing dropped in silence.** Name what you looked at and left out, each with its reason in a few
  words: over budget by how much, sold out, noisy, no pool. For one that is doubtful and not ruled out,
  say what is doubtful: whoever decides may see it differently.
- **Something to fall back on.** If the best one still has to confirm, name one that can be booked now and cancelled free
  of charge, and until when.

**If you work for another agent or for Kami,** report all of this for every option, also for those just
above the budget and those that you left out. Kami joins your report with others and writes to the user,
and it can only pass on what you give it. Put the sites that did not work in one line at the end.

**If you answer the user yourself,** show places on a map with `show_map` where you have that tool. Begin with the option that fits their wishes best, and give them what
they need to decide, with a plan and not only a list. Do not list which sites had errors: that helps
nobody. If something that matters is missing, say what it is and what you do next about it.

If nothing meets every wish, say so with numbers: how many you saw, what the nearest ones cost, and
which wish to loosen to get which place.
