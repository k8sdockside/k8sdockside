package services

import (
	"testing"

	"github.com/k8sdockside/k8sdockside/internal/appconfig"
	"github.com/k8sdockside/k8sdockside/internal/metrics"
)

// Picking the VictoriaMetrics must not take the Prometheus off the list, or
// there would be no way back but typing its address.
func TestSourceOffersTheAlternativesWhenOneIsPicked(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	store, err := appconfig.Open()
	if err != nil {
		t.Fatal(err)
	}
	prometheus := metrics.Endpoint{Namespace: "monitoring", Service: "prometheus", Port: "web", Source: metrics.Discovered, Product: metrics.ProductPrometheus}
	victoria := metrics.Endpoint{Namespace: "vm", Service: "vmselect", Port: "http", Path: "/select/0/prometheus", Source: metrics.Discovered, Product: metrics.ProductVictoriaMetrics}
	s := NewMetricsService(store, nil, nil, nil)
	s.found["ctx"] = []metrics.Endpoint{prometheus, victoria}

	got := s.Source("ctx")
	if got.Endpoint != prometheus || !got.Available || len(got.Found) != 2 {
		t.Fatalf("with nothing picked: %+v, want the Prometheus and both offered", got)
	}

	if _, err := store.SetMetricsEndpoint("ctx", victoria.Describe()); err != nil {
		t.Fatal(err)
	}
	got = s.Source("ctx")
	if got.Endpoint.Describe() != victoria.Describe() || got.Endpoint.Product != metrics.ProductVictoriaMetrics {
		t.Errorf("picked: %+v, want the VictoriaMetrics, named", got.Endpoint)
	}
	if got.Endpoint.Source != metrics.Configured || len(got.Found) != 2 {
		t.Errorf("picked: source %q and %d offered, want configured and still both", got.Endpoint.Source, len(got.Found))
	}
}
