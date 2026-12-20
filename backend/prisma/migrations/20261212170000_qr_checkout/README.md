# QR checkout migration

This additive migration requires PostgreSQL 12 or later and the existing live-cafe and WhatsApp inbox schema. It retains existing rows and inserts a disabled checkout configuration. Run it using the database migration procedure described in the rollout report.
