package kube

// The log overview: what every container in a cluster, or in some of its
// namespaces, has logged lately, as one list.
//
// Kubernetes keeps no index of logs. The only way to see several containers'
// lines together is to ask for each container's own, one request apiece, so
// everything here is bounded -- how many containers, how many lines of each,
// how many in all -- and what a bound left out is reported, because an
// overview that quietly showed half the picture would be read as the whole.

import (
	"bufio"
	"cmp"
	"context"
	"io"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

const (
	// overviewContainers is how many containers one overview reads.
	overviewContainers = 200
	// overviewTail is how many lines are read of each.
	overviewTail int64 = 500
	// overviewLines is how many lines one overview returns, newest kept.
	overviewLines = 10000
	// overviewText is how much of one line is kept, in bytes.
	overviewText = 4096
	// overviewAtOnce is how many containers are read side by side.
	overviewAtOnce = 12
	// overviewTimeout bounds the whole read. What has arrived by then is shown.
	overviewTimeout = 30 * time.Second

	// latestLines is how many lines the dashboard lists. It is also how many
	// are read of each container: the newest lines overall cannot include more
	// than that many from any one, so reading further back would be wasted.
	latestLines = 20
	// deepTail and deepLines are the same two bounds once the reader has asked
	// for more, or for one level only: the errors among a container's last
	// twenty lines are usually none.
	deepTail  int64 = 200
	deepLines int   = 500
	// latestMinutes is how far back they may come from. Long enough that a
	// quiet cluster still has something to show.
	latestMinutes = 60
)

// logBounds is how much one reading takes: lines of each container, and lines
// in all, of one level alone unless that is empty.
type logBounds struct {
	tail  int64
	lines int
	level string
}

// The severities a line is sorted into. A line that does not say is left
// unmarked rather than guessed at.
const (
	LevelError = "error"
	LevelWarn  = "warn"
	LevelInfo  = "info"
	LevelDebug = "debug"
)

// LogEntry is one line in the overview.
type LogEntry struct {
	At        string `json:"at"`
	Namespace string `json:"namespace"`
	Pod       string `json:"pod"`
	Container string `json:"container"`
	// Level is one of the Level constants, or empty when the line does not say.
	Level string `json:"level"`
	Text  string `json:"text"`

	at time.Time
}

// LogFailure is a container whose log could not be read, and why.
type LogFailure struct {
	Namespace string `json:"namespace"`
	Pod       string `json:"pod"`
	Container string `json:"container"`
	Error     string `json:"error"`
}

// LogOverview is what a set of namespaces logged over a window, oldest first.
type LogOverview struct {
	From    string     `json:"from"`
	To      string     `json:"to"`
	Entries []LogEntry `json:"entries"`
	// Containers is how many were read, and Skipped how many were not because
	// there were more than one overview reads.
	Containers int `json:"containers"`
	Skipped    int `json:"skipped"`
	// Partial is how many containers logged more than is read of any one, so
	// that their older lines are missing.
	Partial int `json:"partial"`
	// Truncated says the oldest lines were dropped to keep the total down.
	Truncated bool         `json:"truncated"`
	Failed    []LogFailure `json:"failed"`
}

// logSource is one container to read.
type logSource struct {
	namespace, pod, container string
	restarts                  int32
}

// LogOverview reads the last `minutes` minutes of every container in the given
// namespaces, or in the whole cluster when there are none.
func (w *Watcher) LogOverview(kc Context, namespaces []string, minutes int) (LogOverview, error) {
	if minutes <= 0 {
		minutes = 15
	}
	return w.readLogs(kc, namespaces, minutes, logBounds{tail: overviewTail, lines: overviewLines})
}

// LatestLogs reads the newest few lines of the whole cluster, for the
// dashboard. It asks as many containers as an overview does, but for so little
// of each that it can be repeated while the page is open. Deep reads further
// back, which one level alone always needs.
func (w *Watcher) LatestLogs(kc Context, level string, deep bool) (LogOverview, error) {
	bounds := logBounds{tail: latestLines, lines: latestLines}
	if deep || level != "" {
		bounds = logBounds{tail: deepTail, lines: deepLines, level: level}
	}
	return w.readLogs(kc, nil, latestMinutes, bounds)
}

// readLogs is the reading behind both: it lists the pods, picks the containers
// and gathers what they logged, within the bounds given.
func (w *Watcher) readLogs(kc Context, namespaces []string, minutes int, bounds logBounds) (LogOverview, error) {
	now := time.Now()
	from := now.Add(-time.Duration(minutes) * time.Minute)
	out := LogOverview{
		From:    from.UTC().Format(time.RFC3339),
		To:      now.UTC().Format(time.RFC3339),
		Entries: []LogEntry{},
		Failed:  []LogFailure{},
	}

	err := w.withClient(kc, func(c *clusterClient) error {
		ctx, cancel := context.WithTimeout(context.Background(), overviewTimeout)
		defer cancel()

		var sources []logSource
		within := namespaces
		if len(within) == 0 {
			within = []string{metav1.NamespaceAll}
		}
		for _, ns := range within {
			pods, err := c.typed.CoreV1().Pods(ns).List(ctx, metav1.ListOptions{})
			if err != nil {
				return err
			}
			sources = append(sources, logSourcesOf(pods.Items)...)
		}
		sources, out.Skipped = pickSources(sources, overviewContainers)

		read := func(ctx context.Context, src logSource) (io.ReadCloser, error) {
			since := int64(minutes) * 60
			return c.typed.CoreV1().Pods(src.namespace).GetLogs(src.pod, &corev1.PodLogOptions{
				Container:    src.container,
				Timestamps:   true,
				SinceSeconds: &since,
				TailLines:    ptr(bounds.tail),
			}).Stream(ctx)
		}
		out.gather(ctx, sources, bounds, read)
		return nil
	})
	return out, err
}

// logSourcesOf names the containers that have run and so may have logged.
// Init containers are left out: they ran once, before anything worth watching.
func logSourcesOf(pods []corev1.Pod) []logSource {
	var out []logSource
	for i := range pods {
		pod := &pods[i]
		for _, st := range pod.Status.ContainerStatuses {
			// Waiting to start for the first time. One waiting between crashes
			// has a last run, and the log of that run is what is served.
			if st.State.Running == nil && st.State.Terminated == nil && st.LastTerminationState.Terminated == nil {
				continue
			}
			out = append(out, logSource{pod.Namespace, pod.Name, st.Name, st.RestartCount})
		}
	}
	return out
}

// pickSources keeps at most limit containers and says how many it left out.
// Those that have restarted most come first, being the likeliest to matter.
func pickSources(all []logSource, limit int) ([]logSource, int) {
	slices.SortFunc(all, func(a, b logSource) int {
		return cmp.Or(
			cmp.Compare(b.restarts, a.restarts),
			cmp.Compare(a.namespace, b.namespace),
			cmp.Compare(a.pod, b.pod),
			cmp.Compare(a.container, b.container),
		)
	})
	if len(all) <= limit {
		return all, 0
	}
	return all[:limit], len(all) - limit
}

// gather reads the sources a few at a time into the overview. One that cannot
// be read is listed as failed and costs the others nothing.
func (o *LogOverview) gather(ctx context.Context, sources []logSource, bounds logBounds, open func(context.Context, logSource) (io.ReadCloser, error)) {
	var (
		mu    sync.Mutex
		wait  sync.WaitGroup
		slots = make(chan struct{}, overviewAtOnce)
	)
	for _, src := range sources {
		wait.Add(1)
		slots <- struct{}{}
		go func() {
			defer func() { <-slots; wait.Done() }()

			entries, err := readEntries(ctx, src, open)

			mu.Lock()
			defer mu.Unlock()
			if err != nil && !notYetRunning(err) {
				o.Failed = append(o.Failed, LogFailure{src.namespace, src.pod, src.container, err.Error()})
			}
			if err == nil {
				o.Containers++
			}
			if int64(len(entries)) >= bounds.tail {
				o.Partial++
			}
			// After the count above: a container is read as far back whatever
			// is kept of it.
			if bounds.level != "" {
				entries = slices.DeleteFunc(entries, func(e LogEntry) bool { return e.Level != bounds.level })
			}
			o.Entries = append(o.Entries, entries...)
			// Cut back as it grows rather than once at the end, so a large
			// cluster does not hold every line it was sent.
			if len(o.Entries) > 2*bounds.lines {
				o.trim(bounds.lines)
			}
		}()
	}
	wait.Wait()
	o.trim(bounds.lines)
	slices.SortFunc(o.Failed, func(a, b LogFailure) int {
		return cmp.Or(cmp.Compare(a.Namespace, b.Namespace), cmp.Compare(a.Pod, b.Pod), cmp.Compare(a.Container, b.Container))
	})
}

// trim puts the entries in order and drops the oldest beyond the limit.
func (o *LogOverview) trim(limit int) {
	slices.SortStableFunc(o.Entries, func(a, b LogEntry) int { return a.at.Compare(b.at) })
	if over := len(o.Entries) - limit; over > 0 {
		o.Entries = slices.Clone(o.Entries[over:])
		o.Truncated = true
	}
}

// readEntries reads one container's lines. What was read before a failure is
// returned beside it.
func readEntries(ctx context.Context, src logSource, open func(context.Context, logSource) (io.ReadCloser, error)) ([]LogEntry, error) {
	stream, err := open(ctx, src)
	if err != nil {
		return nil, err
	}
	defer func() { _ = stream.Close() }()

	var out []LogEntry
	lines := bufio.NewScanner(stream)
	lines.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for lines.Scan() {
		// The kubelet puts the time it received the line in front of it.
		stamp, text, _ := strings.Cut(lines.Text(), " ")
		at, err := time.Parse(time.RFC3339Nano, stamp)
		if err != nil {
			continue
		}
		text = ansiCodes.ReplaceAllString(text, "")
		level := logLevel(text)
		if len(text) > overviewText {
			text = strings.ToValidUTF8(text[:overviewText], "") + "…"
		}
		out = append(out, LogEntry{
			At:        at.UTC().Format(time.RFC3339Nano),
			Namespace: src.namespace,
			Pod:       src.pod,
			Container: src.container,
			Level:     level,
			Text:      text,
			at:        at,
		})
	}
	return out, lines.Err()
}

// ansiCodes are the colours a program writes for a terminal.
var ansiCodes = regexp.MustCompile("\x1b\\[[0-9;]*[A-Za-z]")

var (
	// "level":"error", "severity": "WARNING", and pino's "level":50.
	jsonLevel = regexp.MustCompile(`(?i)"(?:level|severity|lvl|loglevel|log\.level)"\s*:\s*"?([a-z]+|\d+)`)
	// level=error, as logrus and slog write it.
	pairLevel = regexp.MustCompile(`(?i)(?:^|\s)(?:level|severity|lvl)="?([a-z]+)`)
	// E0102 15:04:05.678901, which is klog and so most of Kubernetes itself.
	klogLevel = regexp.MustCompile(`^([IWEF])\d{4} \d{2}:\d{2}`)
	// ERROR as a word of its own, in capitals; or [error] in any case.
	wordLevel = regexp.MustCompile(`(?:^|[\s|(:])(TRACE|DEBUG|INFO|NOTICE|WARN|WARNING|ERROR|ERR|SEVERE|CRITICAL|FATAL|PANIC)(?:[\s|):]|$)|(?i:\[(trace|debug|info|notice|warn|warning|error|err|crit|critical|alert|emerg|fatal)\])`)
	// How a program that is going down tends to say so.
	crashLine = regexp.MustCompile(`^(?:panic: |fatal error: |Traceback \(most recent call last\)|Exception in thread |[Ee]rror: )`)
)

// wordWithin is how far into a line a bare word is taken for its severity.
// Further in it is more likely part of the message.
const wordWithin = 120

// logLevel reads how severe a line says it is, or returns "" when it does not
// say. Fields come before words, so that an info line about an ERROR counter
// stays an info line.
func logLevel(text string) string {
	if m := klogLevel.FindStringSubmatch(text); m != nil {
		return levelNamed(m[1])
	}
	for _, field := range []*regexp.Regexp{jsonLevel, pairLevel} {
		if m := field.FindStringSubmatch(text); m != nil {
			if level := levelNamed(m[1]); level != "" {
				return level
			}
		}
	}
	if crashLine.MatchString(text) {
		return LevelError
	}
	if m := wordLevel.FindStringSubmatch(text[:min(len(text), wordWithin)]); m != nil {
		return levelNamed(cmp.Or(m[1], m[2]))
	}
	return ""
}

// levelNamed sorts the many names for a severity into the four shown.
func levelNamed(name string) string {
	switch strings.ToLower(name) {
	case "e", "f", "error", "err", "severe", "crit", "critical", "alert", "emerg", "emergency", "fatal", "panic", "dpanic", "50", "60":
		return LevelError
	case "w", "warn", "warning", "40":
		return LevelWarn
	case "i", "info", "information", "notice", "30":
		return LevelInfo
	case "debug", "trace", "verbose", "10", "20":
		return LevelDebug
	}
	return ""
}
