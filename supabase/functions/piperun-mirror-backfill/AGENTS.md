# Historical CRM mirror
- Use the bounded, ticket-authenticated queue and official sync with backfill=1; two ID-based passes and zero failures are required before cutover, because incremental windows cannot recover old deals.
