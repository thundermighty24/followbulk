# Followbulk database migration history

The production Supabase project has a migration history that is newer and more complete than the SQL files currently tracked in this repository.

Important:
- Do not run `supabase db reset` or rebuild production from this folder as a source of truth.
- The production project currently reports 26 applied migrations.
- This repository currently contains only a subset of the historical migration SQL.
- Export and review the missing migration SQL from the production project before attempting to recreate a local database or set up a new environment.
- Never commit Supabase secrets, service-role keys, GCSMM API keys, sync secrets, or decrypted Vault values.

The deployed Edge Function source files are backed up under `supabase/functions/`. Keep those source backups synchronized with production deployments.

The live project is the authority for current schema and data until the full migration history has been recovered and verified.
