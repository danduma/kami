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
| Booking.com | `https://www.booking.com/searchresults.html?ss=Chiang+Mai&checkin=2027-01-05&checkout=2027-02-02&group_adults=1&no_rooms=1&group_children=0&selected_currency=USD&order=price`. With a gym: `&nflt=hotelfacility%3D11`. Shows the total for the whole stay |
| Agoda | `https://www.agoda.com/search?city=7401&checkIn=2027-01-05&checkOut=2027-02-02&rooms=1&adults=1&children=0`. With a gym: `&hotelFacility=92`. The city's number is in the address after one search there. Shows one night before taxes and fees: choose **Total price for full stay** and the currency once under **Price display**, before you compare |
| Google Hotels | `https://www.google.com/travel/search?q=hotels with gym lisbon 10 may 2027 to 17 may 2027&hl=en&curr=USD`. Look whether it took the dates |
| Kayak, hotels | `https://www.kayak.com/hotels/Chiang-Mai/2027-01-05/2027-02-02/1adults?sort=price_a` |
| Google Flights | `https://www.google.com/travel/flights?q=Flights from BER to LIS on 2027-05-10 one way&hl=en&curr=USD` |
| Amazon | `https://www.amazon.com/s?k=dumbbells`, or the shop of the user's country |

Asked for a human that day: Trip.com, Skyscanner, Expedia, Tripadvisor and Reddit. Begin with the
others. `web_search` often has what is written on these.

The currency on a page can be that of Kami's own place, whatever the address says. Read which one it is.

## Reading long lists

`agent-browser eval 'document.body.innerText'` gives the whole text of a page at once, with prices.
Filter and sort on the site first, so that the best ones come first, and scroll for more if the list
goes on. Put what you find into one table: name, total with taxes, what the user asked for, address.

## Before you answer

- **Enough to choose from.** For "find me a hotel", compare at least three sources, and bring three real
  options that meet the must-haves, if that many exist. One lead is a beginning, not a result.
- **Each one checked.** Open the page of every option that you recommend, with the user's dates. Confirm
  that it is free, the total with taxes and fees, and each must-have. A photo or a recent review settles
  whether a gym is good or was removed.
- **Totals that can be compared.** The same nights and people, taxes in, one currency.
- **Say it as a result.** Begin with the best option, its total and a link that opens with their dates.
  Then the others, and what is still open about each. Do not list which sites had errors: that helps
  nobody. If something that matters is missing, say what it is and what you do next about it.

If nothing meets every wish, say so with numbers: how many you saw, what the nearest ones cost, and
which wish to loosen to get which place.
