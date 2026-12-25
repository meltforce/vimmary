package storage_test

import (
	"context"
	"io/fs"
	"strings"
	"testing"

	"github.com/meltforce/meltkit/pkg/auth"
	"github.com/meltforce/meltkit/pkg/db"
	vimmary "github.com/meltforce/vimmary"
)

// TestMigrate_AppliesEverythingAndIsIdempotent: on a database at the latest
// version a second run changes nothing and reports the same version.
func TestMigrate_AppliesEverythingAndIsIdempotent(t *testing.T) {
	store := emptyTestDB(t)
	dsn := store.Pool.Config().ConnString()

	first, err := vimmary.Migrate(dsn)
	if err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	if first.Ahead || first.Latest == 0 || first.Version != first.Latest {
		t.Fatalf("Migrate = %+v, want the database at the latest version", first)
	}
	var version uint
	if err := store.Pool.QueryRow(context.Background(), `SELECT version FROM schema_migrations`).Scan(&version); err != nil {
		t.Fatal(err)
	}
	if version != first.Latest {
		t.Errorf("schema_migrations.version = %d, want %d", version, first.Latest)
	}
}

// TestMigrate_NewerSchemaIsLeftAlone is the rollback: the database carries a
// version this build has no file for. The build has to start on it.
// db.RunMigrations refuses, which is asserted so the reason for db.Migrate
// stays visible.
func TestMigrate_NewerSchemaIsLeftAlone(t *testing.T) {
	store := emptyTestDB(t)
	ctx := context.Background()
	dsn := store.Pool.Config().ConnString()

	latest, err := vimmary.Migrate(dsn)
	if err != nil {
		t.Fatal(err)
	}
	newer := latest.Latest + 1
	// What a later build's additive migration leaves behind.
	if _, err := store.Pool.Exec(ctx, `CREATE TABLE from_a_later_build (id INT)`); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Pool.Exec(ctx, `UPDATE schema_migrations SET version = $1`, newer); err != nil {
		t.Fatal(err)
	}

	got, err := vimmary.Migrate(dsn)
	if err != nil {
		t.Fatalf("Migrate on a newer schema: %v", err)
	}
	if !got.Ahead || got.Version != newer || got.Latest != latest.Latest {
		t.Errorf("Migrate = %+v, want Ahead at version %d over latest %d", got, newer, latest.Latest)
	}
	var version uint
	var dirty bool
	if err := store.Pool.QueryRow(ctx, `SELECT version, dirty FROM schema_migrations`).Scan(&version, &dirty); err != nil {
		t.Fatal(err)
	}
	if version != newer || dirty {
		t.Errorf("schema_migrations = %d dirty=%v, want %d untouched", version, dirty, newer)
	}
	var kept bool
	if err := store.Pool.QueryRow(ctx, `SELECT to_regclass('from_a_later_build') IS NOT NULL`).Scan(&kept); err != nil {
		t.Fatal(err)
	}
	if !kept {
		t.Error("the later build's table is gone")
	}

	migrations, err := subMigrations()
	if err != nil {
		t.Fatal(err)
	}
	if err := db.RunMigrations(dsn, migrations); err == nil || !strings.Contains(err.Error(), "no migration found") {
		t.Errorf("meltkit's runner on the same database: %v, want its refusal of the unknown version", err)
	}
}

// TestAuthMigrate_NewerSchemaIsLeftAlone: the auth tables have their own
// version table, and a rollback past a meltkit update that added an auth
// migration has to start on it as well.
func TestAuthMigrate_NewerSchemaIsLeftAlone(t *testing.T) {
	store := emptyTestDB(t)
	ctx := context.Background()
	dsn := store.Pool.Config().ConnString()

	latest, err := auth.Migrate(dsn)
	if err != nil {
		t.Fatal(err)
	}
	newer := latest.Latest + 1
	if _, err := store.Pool.Exec(ctx, `UPDATE `+auth.MigrationsTable+` SET version = $1`, newer); err != nil {
		t.Fatal(err)
	}

	got, err := auth.Migrate(dsn)
	if err != nil {
		t.Fatalf("auth.Migrate on a newer schema: %v", err)
	}
	if !got.Ahead || got.Version != newer || got.Latest != latest.Latest {
		t.Errorf("auth.Migrate = %+v, want Ahead at version %d over latest %d", got, newer, latest.Latest)
	}
}

// TestMigrate_DirtySchemaIsAnError: a migration that stopped halfway is not a
// state to start on, for an older build or a newer one.
func TestMigrate_DirtySchemaIsAnError(t *testing.T) {
	store := emptyTestDB(t)
	dsn := store.Pool.Config().ConnString()
	if _, err := store.Pool.Exec(context.Background(), `UPDATE schema_migrations SET dirty = true`); err != nil {
		t.Fatal(err)
	}
	if _, err := vimmary.Migrate(dsn); err == nil || !strings.Contains(err.Error(), "dirty") {
		t.Errorf("Migrate on a dirty schema: %v, want an error naming it", err)
	}
}

func subMigrations() (fs.FS, error) {
	return fs.Sub(vimmary.MigrationsFS, "migrations")
}
