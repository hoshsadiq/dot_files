package main

import (
	"fmt"
	"os"
	"sort"
	"text/tabwriter"
)

// scanTrip prices every candidate destination of a trip and returns what it saw.
// Nothing is written here, so callers decide whether to persist the result.
func scanTrip(trip Trip, only string, onlyLengths []int) ([]Observation, error) {
	sweep := onlyLengths
	if len(sweep) == 0 {
		sweep = lengths(trip.DaysFrom, trip.DaysTo)
	}
	var out []Observation
	for _, destination := range trip.Destinations {
		if only != "" && destination != only {
			continue
		}
		obs, err := scanDestination(trip, destination, sweep)
		if err != nil {
			return out, err
		}
		out = append(out, *obs)
	}
	return out, nil
}

// scanDestination keeps the cheapest (date, length) pair across the swept
// lengths. Each length is one fli call covering the whole window.
func scanDestination(trip Trip, destination string, sweep []int) (*Observation, error) {
	var best *datePrice
	bestLength := 0
	for _, days := range sweep {
		candidate, err := cheapestDate(trip.Origin, destination, trip, days)
		if err != nil {
			return nil, err
		}
		if candidate != nil && (best == nil || candidate.Price < best.Price) {
			best, bestLength = candidate, days
		}
	}
	if best == nil {
		return nil, fmt.Errorf("no fares found for %s-%s in %s", trip.Origin, destination, window(trip))
	}
	return &Observation{
		TS:          timestamp(),
		Source:      "fli",
		Trip:        trip.Name,
		Origin:      trip.Origin,
		Destination: destination,
		Window:      window(trip),
		DaysFrom:    trip.DaysFrom,
		DaysTo:      trip.DaysTo,
		Cabin:       trip.Cabin,
		Currency:    trip.Currency,
		BestDate:    best.DepartureDate,
		BestDays:    bestLength,
		Price:       best.Price,
	}, nil
}

func persist(observations []Observation) error {
	for _, obs := range observations {
		if err := appendObservation(obs); err != nil {
			return err
		}
	}
	return nil
}

func cmdScan(args []string) error {
	set := newFlags("scan")
	tripName := set.String("trip", "", "trip to scan")
	only := set.String("dest", "", "price a single destination")
	days := set.String("days", "", "override the trip's length range")
	if err := set.Parse(args); err != nil {
		return err
	}
	trip, err := requireTrip(*tripName)
	if err != nil {
		return err
	}
	sweep, err := overrideLengths(*days)
	if err != nil {
		return err
	}
	observations, err := scanTrip(trip, splitFirst(*only), sweep)
	if err != nil {
		return persist(observations)
	}
	if err := persist(observations); err != nil {
		return err
	}
	printObservations(observations)
	return nil
}

func overrideLengths(value string) ([]int, error) {
	if value == "" {
		return nil, nil
	}
	from, to, err := parseDays(value)
	if err != nil {
		return nil, err
	}
	return lengths(from, to), nil
}

func splitFirst(value string) string {
	items := splitList(value)
	if len(items) == 0 {
		return ""
	}
	return items[0]
}

func printObservations(observations []Observation) {
	out := tabwriter.NewWriter(os.Stdout, 0, 0, 2, ' ', 0)
	fmt.Fprintln(out, "DEST\tDEPART\tDAYS\tPRICE\tCHANGE")
	for _, obs := range observations {
		fmt.Fprintf(out, "%s\t%s\t%d\t%s %.0f\t%s\n",
			obs.Destination, obs.BestDate, obs.BestDays, obs.Currency, obs.Price,
			deltaNote(obs, historyFor(obs)))
	}
	out.Flush()
}

// historyFor loads the series a new observation should be judged against.
func historyFor(obs Observation) []Observation {
	all, err := loadHistory()
	if err != nil {
		return nil
	}
	var series []Observation
	for _, row := range all {
		if row.Origin != obs.Origin || row.Destination != obs.Destination {
			continue
		}
		if row.Cabin != obs.Cabin || row.Window != obs.Window {
			continue
		}
		series = append(series, row)
	}
	return series
}

// deltaNote compares a fresh observation against the series behind it.
func deltaNote(obs Observation, series []Observation) string {
	if len(series) < 2 {
		return "no baseline yet"
	}
	low, median := spread(series)
	switch {
	case obs.Price < low:
		return fmt.Sprintf("new low (previous %.0f)", low)
	case obs.Price == low:
		return fmt.Sprintf("still at the low of %.0f", low)
	case obs.Price > median:
		return fmt.Sprintf("+%.0f%% against median %.0f", 100*(obs.Price-median)/median, median)
	default:
		return fmt.Sprintf("%.0f%% below median %.0f", 100*(median-obs.Price)/median, median)
	}
}

func spread(series []Observation) (float64, float64) {
	prices := make([]float64, 0, len(series))
	for _, row := range series {
		prices = append(prices, row.Price)
	}
	sort.Float64s(prices)
	return prices[0], prices[len(prices)/2]
}

func cmdCompare(args []string) error {
	set := newFlags("compare")
	tripName := set.String("trip", "", "trip to compare")
	if err := set.Parse(args); err != nil {
		return err
	}
	trip, err := requireTrip(*tripName)
	if err != nil {
		return err
	}
	all, err := loadHistory()
	if err != nil {
		return err
	}
	latest := latestPerDestination(trip, all)
	if len(latest) == 0 {
		fmt.Printf("no scans for %s yet, run travel scan --trip %s\n", trip.Name, trip.Name)
		return nil
	}
	out := tabwriter.NewWriter(os.Stdout, 0, 0, 2, ' ', 0)
	fmt.Fprintln(out, "DEST\tDEPART\tDAYS\tPRICE\tPREVIOUS")
	for _, destination := range trip.Destinations {
		obs, ok := latest[destination]
		if !ok {
			fmt.Fprintf(out, "%s\t-\t-\t-\tnot scanned\n", destination)
			continue
		}
		fmt.Fprintf(out, "%s\t%s\t%d\t%s %.0f\t%s\n",
			destination, obs.BestDate, obs.BestDays, obs.Currency, obs.Price, previousNote(obs, all))
	}
	out.Flush()
	return nil
}

func latestPerDestination(trip Trip, all []Observation) map[string]Observation {
	out := map[string]Observation{}
	for _, row := range all {
		if row.Trip != trip.Name {
			continue
		}
		if current, ok := out[row.Destination]; !ok || row.TS > current.TS {
			out[row.Destination] = row
		}
	}
	return out
}

func previousNote(obs Observation, all []Observation) string {
	var previous *Observation
	for i := range all {
		row := all[i]
		if row.Trip != obs.Trip || row.Destination != obs.Destination || row.TS >= obs.TS {
			continue
		}
		if previous == nil || row.TS > previous.TS {
			previous = &all[i]
		}
	}
	if previous == nil {
		return "first scan"
	}
	change := 100 * (obs.Price - previous.Price) / previous.Price
	return fmt.Sprintf("%.0f on %s (%+.0f%%)", previous.Price, previous.BestDate, change)
}

func cmdHistory(args []string) error {
	if len(args) < 2 {
		return fmt.Errorf("history needs ORIGIN DEST")
	}
	origin, destination := splitFirst(args[0]), splitFirst(args[1])
	all, err := loadHistory()
	if err != nil {
		return err
	}
	series := filterRoute(all, origin, destination)
	if len(series) == 0 {
		fmt.Printf("nothing recorded for %s-%s yet\n", origin, destination)
		return nil
	}
	low, median := spread(series)
	fmt.Printf("%s-%s: %d sightings, low %.0f, median %.0f, last %s %.0f on %s\n",
		origin, destination, len(series), low, median, series[len(series)-1].Currency,
		series[len(series)-1].Price, series[len(series)-1].TS[0:10])
	return nil
}

func filterRoute(all []Observation, origin, destination string) []Observation {
	var out []Observation
	for _, row := range all {
		if row.Origin == origin && row.Destination == destination {
			out = append(out, row)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].TS < out[j].TS })
	return out
}
