package main

import (
	"flag"
	"fmt"
	"os"
	"sort"
	"strings"
	"text/tabwriter"
)

func cmdTrip(args []string) error {
	if len(args) == 0 {
		return fmt.Errorf("trip needs add, list, show or rm")
	}
	switch args[0] {
	case "add":
		return tripAdd(args[1:])
	case "list":
		return tripList()
	case "show":
		return tripShow(args[1:])
	case "rm":
		return tripRemove(args[1:])
	default:
		return fmt.Errorf("unknown trip action %q", args[0])
	}
}

type addFlags struct {
	origin   *string
	dest     *string
	from     *string
	to       *string
	days     *string
	cabin    *string
	currency *string
}

func bindAddFlags(set *flag.FlagSet) addFlags {
	return addFlags{
		origin:   set.String("origin", "", "departure airport"),
		dest:     set.String("dest", "", "comma-separated candidate destinations"),
		from:     set.String("from", "", "window start, YYYY-MM-DD"),
		to:       set.String("to", "", "window end, YYYY-MM-DD"),
		days:     set.String("days", "3-9", "trip length in days, or a range"),
		cabin:    set.String("cabin", "ECONOMY", "cabin class"),
		currency: set.String("currency", "GBP", "currency code"),
	}
}

func (f addFlags) validate() error {
	for label, value := range map[string]string{
		"--origin": *f.origin,
		"--dest":   *f.dest,
		"--from":   *f.from,
		"--to":     *f.to,
	} {
		if value == "" {
			return fmt.Errorf("trip add needs %s", label)
		}
	}
	return nil
}

func tripAdd(args []string) error {
	// The name leads, because Go's flag package stops at the first positional.
	if len(args) == 0 {
		return fmt.Errorf("trip add needs a name")
	}
	name := args[0]
	set := newFlags("trip add")
	flags := bindAddFlags(set)
	if err := set.Parse(args[1:]); err != nil {
		return err
	}
	if set.NArg() != 0 {
		return fmt.Errorf("unexpected argument %q", set.Arg(0))
	}
	if err := flags.validate(); err != nil {
		return err
	}
	fromDays, toDays, err := parseDays(*flags.days)
	if err != nil {
		return err
	}
	trips, err := loadTrips()
	if err != nil {
		return err
	}
	if _, exists := trips[name]; exists {
		return fmt.Errorf("trip %q already exists, remove it first", name)
	}
	trip := Trip{
		Name:         name,
		Origin:       splitList(*flags.origin)[0],
		Destinations: splitList(*flags.dest),
		From:         *flags.from,
		To:           *flags.to,
		DaysFrom:     fromDays,
		DaysTo:       toDays,
		Cabin:        firstOr(*flags.cabin, "ECONOMY"),
		Currency:     firstOr(*flags.currency, "GBP"),
	}
	trips[name] = trip
	if err := saveTrips(trips); err != nil {
		return err
	}
	fmt.Printf("added %s: %s -> %s, %s to %s, %d-%d days\n",
		name, trip.Origin, joinDests(trip.Destinations), trip.From, trip.To, fromDays, toDays)
	return nil
}

func tripList() error {
	trips, err := loadTrips()
	if err != nil {
		return err
	}
	if len(trips) == 0 {
		fmt.Println("no trips yet, add one with travel trip add")
		return nil
	}
	names := make([]string, 0, len(trips))
	for name := range trips {
		names = append(names, name)
	}
	sort.Strings(names)

	out := tabwriter.NewWriter(os.Stdout, 0, 0, 2, ' ', 0)
	fmt.Fprintln(out, "TRIP\tROUTE\tWINDOW\tDAYS\tCABIN")
	for _, name := range names {
		trip := trips[name]
		fmt.Fprintf(out, "%s\t%s -> %s\t%s..%s\t%d-%d\t%s\n",
			trip.Name, trip.Origin, joinDests(trip.Destinations), trip.From, trip.To,
			trip.DaysFrom, trip.DaysTo, trip.Cabin)
	}
	return out.Flush()
}

func tripShow(args []string) error {
	if len(args) == 0 {
		return fmt.Errorf("trip show needs a name")
	}
	trip, err := requireTrip(args[0])
	if err != nil {
		return err
	}
	fmt.Printf("%s: %s -> %s\n window %s .. %s\n lengths %d-%d days\n cabin %s, currency %s\n",
		trip.Name, trip.Origin, joinDests(trip.Destinations), trip.From, trip.To,
		trip.DaysFrom, trip.DaysTo, trip.Cabin, trip.Currency)
	return nil
}

func tripRemove(args []string) error {
	if len(args) == 0 {
		return fmt.Errorf("trip rm needs a name")
	}
	trips, err := loadTrips()
	if err != nil {
		return err
	}
	if _, ok := trips[args[0]]; !ok {
		return fmt.Errorf("no trip named %q", args[0])
	}
	delete(trips, args[0])
	if err := saveTrips(trips); err != nil {
		return err
	}
	fmt.Printf("removed %s\n", args[0])
	return nil
}

func joinDests(destinations []string) string { return strings.Join(destinations, ",") }

// firstOr upper-cases the first item of a possible list and falls back when the
// value is empty, so flags accept either "gbp" or "GBP,USD".
func firstOr(value, fallback string) string {
	items := splitList(value)
	if len(items) == 0 {
		return fallback
	}
	return items[0]
}
