package vimmary

import (
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"os"

	"github.com/golang-migrate/migrate/v4"
	_ "github.com/golang-migrate/migrate/v4/database/postgres" // the postgres:// driver
	"github.com/golang-migrate/migrate/v4/source"
	"github.com/golang-migrate/migrate/v4/source/iofs"
)

// MigrationsFS contains the embedded SQL migration files.
//
//go:embed migrations/*.sql
var MigrationsFS embed.FS

// Migration reports what Migrate found and did.
type Migration struct {
	// Version is the schema version of the database afterwards.
	Version uint
	// Latest is the highest version this build carries.
	Latest uint
	// Ahead is true when the database was already above Latest and nothing
	// was applied.
	Ahead bool
}

// Migrate brings the database at dsn up to the embedded migrations.
//
// A database above every embedded version is left alone and reported as
// Ahead rather than refused. That is the state after a rollback: the deploy
// resets only the image, so the previous build starts on the schema its
// successor migrated. Migrations are additive (scripts/check-migrations.sh,
// REVIEW.md rule 3), which is what makes running on a newer schema safe.
// golang-migrate's own Up refuses such a database ("no migration found for
// version N"), and the process would exit before it opened a listener.
//
// A dirty database is still an error: a migration stopped halfway, and
// neither an older nor a newer build can know what state the schema is in.
func Migrate(dsn string) (Migration, error) {
	sub, err := fs.Sub(MigrationsFS, "migrations")
	if err != nil {
		return Migration{}, fmt.Errorf("load embedded migrations: %w", err)
	}
	src, err := iofs.New(sub, ".")
	if err != nil {
		return Migration{}, fmt.Errorf("creating migration source: %w", err)
	}
	latest, err := latestVersion(src)
	if err != nil {
		return Migration{}, err
	}
	m, err := migrate.NewWithSourceInstance("iofs", src, dsn)
	if err != nil {
		return Migration{}, fmt.Errorf("creating migrator: %w", err)
	}
	defer func() { _, _ = m.Close() }()

	current, dirty, err := m.Version()
	switch {
	case errors.Is(err, migrate.ErrNilVersion):
		// An empty database; Up applies everything.
	case err != nil:
		return Migration{}, fmt.Errorf("reading schema version: %w", err)
	case dirty:
		return Migration{}, fmt.Errorf("schema is dirty at version %d: a migration stopped halfway and has to be repaired by hand", current)
	case current > latest:
		return Migration{Version: current, Latest: latest, Ahead: true}, nil
	}

	if err := m.Up(); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		return Migration{}, fmt.Errorf("running migrations: %w", err)
	}
	return Migration{Version: latest, Latest: latest}, nil
}

// latestVersion walks the source to its last migration.
func latestVersion(src source.Driver) (uint, error) {
	version, err := src.First()
	if err != nil {
		return 0, fmt.Errorf("reading embedded migrations: %w", err)
	}
	for {
		next, err := src.Next(version)
		if errors.Is(err, os.ErrNotExist) {
			return version, nil
		}
		if err != nil {
			return 0, fmt.Errorf("reading embedded migrations: %w", err)
		}
		version = next
	}
}
