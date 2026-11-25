---
name: flight-research
description: Find the cheapest way to make a trip. Use when asked about flights, fares, trips, destinations, travel dates, award seats or accommodation, and when comparing where to go or when to book. Covers the travel CLI, the flight sources, stay search, and the order to search in so cheap fares are actually found.
metadata:
  version: "1.0"
  tags: "travel flights fares trips accommodation awards"
---

# Flight research

Cheap fares come from searching in the right order. More sites does not help.

Sweep dates before sources. Resolve airports before pricing. Compare engines last.

## Sources and what each answers

| Source | Answers | Reach it |
| --- | --- | --- |
| `fli` (Google Flights) | what a fare costs, including OTA and leisure inventory | `travel` CLI, `flights_search_flights` |
| `itamx` (ITA Matrix) | whether a routing is legal, and which booking class | `itamx` CLI, `ita_search_flights` |
| Kiwi | self-transfer combinations no single airline sells | `kiwi_search-flight` |
| Skiplagged | hidden-city fares, award seats, and hotels | `skiplagged_sk_flights_search`, `skiplagged_sk_award_search`, `travel stay` |
| LetsFG | a fifth opinion when a fare looks wrong | `letsfg`, after sign-in |
| Trivago, NomadNext, Airbnb | accommodation, by city | `travel stay` |

**Precedence.** `fli` is the price of record. `itamx` is the truth about construction.

Never merge two sources into one number. Report both, named.

On LHR to JFK for one date, `fli` returned GBP 306 and `itamx` returned GBP 961. Both are correct answers to different questions.

## Search order

1. **Dates.** A window beats a day. `travel scan` sweeps the window for the length range.
2. **Airports.** Resolve city to airports before pricing. LON means LHR, LGW, STN, LTN. Use `fli find_airports` or `skiplagged_sk_resolve_location`.
3. **Construction.** When no single ticket covers the route, try Kiwi for self-transfer, then two one-ways as separate tickets. Confirm with `itamx --via` that no legal single ticket exists first.
4. **Fare class.** `itamx --rbd` and `--detail 5` show which bucket the cheap fare sits in. A low price in a punitive bucket is not a low price.
5. **Point of sale.** `itamx --sales-city` and `--currency` change which fares are offered. No OTA interface exposes this lever, and it is worth one attempt on long haul.
6. **Alternates.** Hidden city, award seats, nearby airports, overnight positioning.

Stop when two steps in a row fail to move the price. Say so instead of running the whole ladder.

## The travel CLI

```
travel trip add NAME --origin LHR --dest TLL,RIX --from 2027-05-01 --to 2027-05-31 --days 3-9
travel scan --trip NAME            # price fares for every candidate destination
travel stay --trip NAME            # price beds, same window, four engines
travel compare --trip NAME         # fare beside bed, per destination, length, currency
travel history ORIGIN DEST         # what this route has cost before
travel check [--trip NAME]         # re-price fares and report movement
travel resume [--trip NAME]        # briefing for a fresh session
```

State is append-only under `$XDG_STATE_HOME/travel`. One scan stores one row per destination: the winning date, length and price. Grid cells are noise and are not kept.

A trip is a question, not a query: origin, candidate destinations, window, and maximum length. Two trips coexist independently. One trip with three candidates answers "which is cheaper" in a single `compare`.

## Stays

Search stays for the same nights as the flight, in the city rather than at the airport. A 104 fare with 80 nights loses to a 140 fare with 45 nights. Never compare seven nights against five.

`travel stay` prices four engines. Skiplagged and Trivago quote pounds, NomadNext and Airbnb quote dollars, and nothing converts. Stays are priced at the shortest and longest length of the range, nothing between.

## Reading compare

One line per destination, length and currency. The fare sits beside the bed, and a total appears only when both were priced at the same length in the same currency.

A fare that won between the trip's two ends has no bed at that length, so its row reads `no bed`. An operator who never runs `travel stay` sees `no bed` in every total cell.

Rows answer the trip as it stands now. Retuning a trip hides the rows from the old definition instead of reconciling them. Rows this build cannot read are reported on stderr and left in the file, never rewritten or dropped.

## How airlines move the price

A quoted fare is an offer shaped by rules, inventory and channel. Treat each row as a check to run, not trivia.

| Tactic | What you see | Counter |
| --- | --- | --- |
| Advance-purchase cliffs at 21, 14 and 7 days | cheap buckets vanish as departure nears | outside the cliff, waiting is fine. Inside it, buy |
| Bucket depletion | a price jump with no route or date change | check history. Jumps often reverse within days |
| Round trip against two one-ways | the sum is far from the through fare | price both, use the cheaper unless connections break |
| Codeshare twins | one operating flight, two numbers, two prices | group by departure time, take the cheaper |
| Point of sale | same seat, different price by sales city or currency | `itamx --sales-city` and `--currency` |
| Hidden city | a longer itinerary costs less than your leg | `skiplagged`. Know that skipped segments can be voided |
| Split ticketing | no single ticket exists, two do | Kiwi self-transfer, or two separate tickets. Neither is protected |
| Unbundled budget fares | headline price excludes bag, seat and airport fees | compare total cost, not headline. `exclude_basic_economy` where offered |
| Married-segment rules | a cheap leg cannot be sold alone | restructure the itinerary rather than fight it |
| Free stopovers | one fare reaches two destinations | check programme rules before buying two tickets |
| Dynamic award pricing | the same seat costs more miles next month | compare against cash with `sk_award_search` |
| Ghost inventory | an OTA price nobody can book | confirm on a second source before quoting |
| Schedule change after booking | free rerouting, sometimes a better routing | a reason to book early on unstable routes |
| Minimum stay and Saturday-night rules | short weekend trips price higher | test a Sunday return before assuming |

## How hotels move the price

| Tactic | What you see | Counter |
| --- | --- | --- |
| Rate parity versus member rates | the chain's own site beats every OTA | check the property site before booking an OTA |
| Refundable premium | flexible rate is 10 to 25 percent higher | decide cancellation value before comparing |
| Excluded taxes and resort fees | displayed nightly price excludes city tax | add mandatory fees before comparing |
| Room only against breakfast | the gap is per person per day | compare like for like |
| Length-of-stay discounts | five nights for four, or a weekly rate | test a longer stay, it is often cheaper per night |
| Non-refundable prepay | cheapest rate, no cancellation | only for trips that are certain |
| Wholesale and opaque inventory | same room, different channel, different price | cross-check two metasearch sources |
| Occupancy fees | extra guest charged at the desk | declare the real party size when searching |
| Airbnb fees | cleaning plus service can double the nightly | compare effective per-night, taxes included |
| Currency and dynamic conversion | paying in your home currency costs more | pay in the property's currency |
| Review inflation | scores differ across sites | read the worst recent reviews, not the average |

## Reporting a trap

When a trap changes the answer, say which one and what it changed. "The 180 fare excludes a checked bag, which adds 60, so the 210 all-in fare wins" is useful. "The fare looks suspicious" is not.

## Rules

- Label every price with its source and the time it was fetched. Fares go stale within minutes.
- Confirm a fare on a second source before calling it bookable.
- Quote the date and length next to the price, or the number means nothing.
- When sources disagree, show both. Do not average them, and do not pick one silently.
- If nothing is cheap, say so. A made-up deal is worse than no deal.
