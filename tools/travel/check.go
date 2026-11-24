package main

import (
	"fmt"
	"os/exec"
	"sort"
	"strings"
	"time"
)

// checkTrip re-scans one trip and reports what moved. The threshold is the
// drop, in percent, that is worth waking someone for.
func checkTrip(trip Trip, threshold float64) ([]string, error) {
	observations, err := scanTrip(trip, scanOptions{sources: splitListCSV("fli,kiwi")})
	if err != nil {
		return nil, err
	}
	var notes []string
	for _, obs := range observations {
		series := historyFor(obs)
		if worthTelling(obs, series, threshold) {
			notes = append(notes, fmt.Sprintf("%s %s: %s %.0f, %s",
				obs.Destination, obs.BestDate, obs.Currency, obs.Price, deltaNote(obs, series)))
		}
	}
	if err := persist(observations); err != nil {
		return notes, err
	}
	return notes, nil
}

// worthTelling is true for a new low or a drop of at least threshold percent
// against the last sighting, which is the only movement worth a notification.
func worthTelling(obs Observation, series []Observation, threshold float64) bool {
	if len(series) < 2 {
		return true
	}
	low, _ := spread(series)
	if obs.Price <= low {
		return true
	}
	last := series[len(series)-1].Price
	return 100*(last-obs.Price)/last >= threshold
}

func cmdCheck(args []string) error {
	set := newFlags("check")
	tripName := set.String("trip", "", "check one trip only")
	threshold := set.Float64("threshold", 10, "percent drop worth reporting")
	notify := set.Bool("notify", false, "raise a macOS notification")
	catchUp := set.Int("catch-up", 0, "skip when the newest observation is younger than this many minutes")
	if err := set.Parse(args); err != nil {
		return err
	}
	if *catchUp > 0 && seenWithin(*catchUp) {
		fmt.Printf("skipped: prices checked less than %d minutes ago\n", *catchUp)
		return nil
	}
	targets, err := checkTargets(*tripName)
	if err != nil {
		return err
	}
	if len(targets) == 0 {
		fmt.Println("no trips to check")
		return nil
	}

	var notes []string
	for _, trip := range targets {
		tripNotes, err := checkTrip(trip, *threshold)
		if err != nil {
			fmt.Printf("%s: %v\n", trip.Name, err)
			continue
		}
		notes = append(notes, prefix(trip.Name, tripNotes)...)
	}
	report(notes)
	if *notify && len(notes) > 0 {
		return notifyMacOS(notes)
	}
	return nil
}

// seenWithin reports whether the newest observation is recent enough that a
// scheduled run would only re-price what was just priced.
func seenWithin(minutes int) bool {
	all, err := loadHistory()
	if err != nil || len(all) == 0 {
		return false
	}
	newest := all[0].TS
	for _, row := range all {
		if row.TS > newest {
			newest = row.TS
		}
	}
	stamp, err := time.Parse(time.RFC3339, newest)
	if err != nil {
		return false
	}
	return time.Since(stamp) < time.Duration(minutes)*time.Minute
}

func checkTargets(name string) ([]Trip, error) {
	if name != "" {
		trip, err := requireTrip(name)
		if err != nil {
			return nil, err
		}
		return []Trip{trip}, nil
	}
	trips, err := loadTrips()
	if err != nil {
		return nil, err
	}
	names := make([]string, 0, len(trips))
	for key := range trips {
		names = append(names, key)
	}
	sort.Strings(names)
	out := make([]Trip, 0, len(names))
	for _, key := range names {
		out = append(out, trips[key])
	}
	return out, nil
}

func prefix(name string, notes []string) []string {
	out := make([]string, 0, len(notes))
	for _, note := range notes {
		out = append(out, name+"/"+note)
	}
	return out
}

func report(notes []string) {
	if len(notes) == 0 {
		fmt.Println("nothing moved enough to report")
		return
	}
	for _, note := range notes {
		fmt.Println(note)
	}
}

func notifyMacOS(notes []string) error {
	title := "travel"
	body := strings.Join(notes, " | ")
	if len(body) > 200 {
		body = body[:197] + "..."
	}
	script := fmt.Sprintf(`display notification %q with title %q`, body, title)
	return exec.Command("osascript", "-e", script).Run()
}
