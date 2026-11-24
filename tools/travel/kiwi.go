package main

import (
	"encoding/json"
	"time"
)

const kiwiURL = "https://mcp.kiwi.com"

type kiwiItinerary struct {
	Price    float64 `json:"price"`
	Outbound struct {
		DepartureTime string `json:"departureTime"`
	} `json:"outbound"`
	Inbound *struct {
		DepartureTime string `json:"departureTime"`
	} `json:"inbound"`
}

type kiwiPayload struct {
	Itineraries []kiwiItinerary `json:"itineraries"`
}

// kiwiCheapest asks Kiwi for the cheapest itinerary in the trip's window and
// length range. Kiwi allows self-transfer combinations, which is where it beats
// a single-ticket search on awkward routes.
func kiwiCheapest(trip Trip, destination string) (*Observation, error) {
	best, bestNights, ok, err := kiwiAttempt(trip, destination)
	if err != nil {
		return nil, err
	}
	if !ok {
		// Kiwi intermittently answers with no return legs for the same query,
		// so an empty result is only believed on the second attempt.
		best, bestNights, ok, err = kiwiAttempt(trip, destination)
		if err != nil || !ok {
			return nil, err
		}
	}
	return &Observation{
		TS:          timestamp(),
		Source:      "kiwi",
		Trip:        trip.Name,
		Origin:      trip.Origin,
		Destination: destination,
		Window:      window(trip),
		DaysFrom:    trip.DaysFrom,
		DaysTo:      trip.DaysTo,
		Cabin:       trip.Cabin,
		Currency:    trip.Currency,
		BestDate:    dateOnly(best.Outbound.DepartureTime),
		BestDays:    bestNights,
		Price:       best.Price,
	}, nil
}

func kiwiAttempt(trip Trip, destination string) (kiwiItinerary, int, bool, error) {
	client := newMCPClient(kiwiURL)
	raw, err := client.callTool("search-flight", map[string]any{
		"flyFrom":             trip.Origin,
		"flyTo":               destination,
		"departureDate":       trip.From,
		"departureDateTo":     trip.To,
		"nights_in_dst_from":  trip.DaysFrom,
		"nights_in_dst_to":    trip.DaysTo,
		"adults":              1,
		"currency":            trip.Currency,
		"sort":                "price",
		"allow_self_transfer": true,
	})
	if err != nil {
		return kiwiItinerary{}, 0, false, err
	}
	var payload kiwiPayload
	if err := json.Unmarshal(raw, &payload); err != nil {
		return kiwiItinerary{}, 0, false, err
	}
	best, nights, ok := cheapestKiwi(payload.Itineraries)
	return best, nights, ok, nil
}

func cheapestKiwi(rows []kiwiItinerary) (kiwiItinerary, int, bool) {
	var best kiwiItinerary
	nights := 0
	found := false
	for _, row := range rows {
		if row.Price <= 0 || row.Inbound == nil {
			continue
		}
		if !found || row.Price < best.Price {
			best, nights, found = row, nightsBetween(row), true
		}
	}
	return best, nights, found
}

func nightsBetween(row kiwiItinerary) int {
	out, err := time.Parse("2006-01-02T15:04:05", row.Outbound.DepartureTime)
	if err != nil {
		return 0
	}
	back, err := time.Parse("2006-01-02T15:04:05", row.Inbound.DepartureTime)
	if err != nil {
		return 0
	}
	return int(back.Sub(out).Hours() / 24)
}

func dateOnly(stamp string) string {
	if len(stamp) >= 10 {
		return stamp[:10]
	}
	return stamp
}
