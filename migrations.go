package vimmary

import (
	"embed"
	"fmt"
	"io/fs"

	"github.com/meltforce/meltkit/pkg/db"
)

// MigrationsFS contains the embedded SQL migration files.
//
//go:embed migrations/*.sql
var MigrationsFS embed.FS

// Migrate brings the database at dsn up to the embedded migrations.
//
// It uses db.Migrate and not db.RunMigrations: a database above every
// embedded version is left alone and reported as Ahead rather than refused.
// That is the state after a rollback: the deploy resets only the image, so
// the previous build starts on the schema its successor migrated. Migrations
// are additive (scripts/check-migrations.sh, REVIEW.md rule 3), which is what
// makes running on a newer schema safe.
func Migrate(dsn string) (db.Migration, error) {
	sub, err := fs.Sub(MigrationsFS, "migrations")
	if err != nil {
		return db.Migration{}, fmt.Errorf("load embedded migrations: %w", err)
	}
	return db.Migrate(dsn, sub)
}
