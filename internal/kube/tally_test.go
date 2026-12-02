package kube

import (
	"testing"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

func object(content map[string]any) *unstructured.Unstructured {
	return &unstructured.Unstructured{Object: content}
}

func TestFieldPathReadsADottedPath(t *testing.T) {
	app := object(map[string]any{
		"status": map[string]any{"health": map[string]any{"status": "Degraded"}},
	})

	if got := FieldPath("status.health.status").Value(app); got != "Degraded" {
		t.Errorf("value = %q, want Degraded", got)
	}
	// An object that has not been reconciled yet has no status at all, which is
	// an ordinary answer rather than a failure.
	if got := FieldPath("status.health.status").Value(object(map[string]any{})); got != "" {
		t.Errorf("value = %q, want empty for a missing field", got)
	}
}

// A bool or a number reads as JSON writes it, so an action can be offered only
// while spec.suspend is not "true". A map or a list has no one value to read.
func TestFieldPathReadsScalarsAsText(t *testing.T) {
	ks := object(map[string]any{
		"spec": map[string]any{"suspend": true, "replicas": int64(3), "ratio": 0.5, "sourceRef": map[string]any{"kind": "GitRepository"}},
	})
	for path, want := range map[string]string{
		"spec.suspend":   "true",
		"spec.replicas":  "3",
		"spec.ratio":     "0.5",
		"spec.sourceRef": "",
		"spec.missing":   "",
	} {
		if got := FieldPath(path).Value(ks); got != want {
			t.Errorf("%s = %q, want %q", path, got, want)
		}
	}
}

// Conditions are the near-universal Kubernetes idiom and a dotted path cannot
// reach into a list, which is the whole reason for the second form.
func TestFieldPathReadsACondition(t *testing.T) {
	release := object(map[string]any{
		"status": map[string]any{"conditions": []any{
			map[string]any{"type": "Reconciling", "status": "False"},
			map[string]any{"type": "Ready", "status": "True"},
		}},
	})

	if got := FieldPath("status.conditions[Ready]").Value(release); got != "True" {
		t.Errorf("value = %q, want True", got)
	}
	if got := FieldPath("status.conditions[Stalled]").Value(release); got != "" {
		t.Errorf("value = %q, want empty for a condition that is not there", got)
	}
}

func TestFieldPathValid(t *testing.T) {
	good := []string{"status.health.status", "status.phase", "status.conditions[Ready]", "spec.suspend"}
	for _, path := range good {
		if !FieldPath(path).Valid() {
			t.Errorf("Valid(%q) = false, want true", path)
		}
	}

	bad := []string{"", "status..phase", "status.$(whoami)", "status.conditions[]", "status.conditions[Ready", "a b"}
	for _, path := range bad {
		if FieldPath(path).Valid() {
			t.Errorf("Valid(%q) = true, want false", path)
		}
	}
}

func TestIsKnownKind(t *testing.T) {
	good := []string{"pods", "deployments", "helmreleases", "crd:applications.argoproj.io"}
	for _, kind := range good {
		if !IsKnownKind(kind) {
			t.Errorf("IsKnownKind(%q) = false, want true", kind)
		}
	}

	bad := []string{"", "widgets", "crd:", "crd:applications", "plugin:argocd/applications"}
	for _, kind := range bad {
		if IsKnownKind(kind) {
			t.Errorf("IsKnownKind(%q) = true, want false", kind)
		}
	}
}
