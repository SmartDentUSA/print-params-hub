# Historical CRM mirror
- Use the bounded, ticket-authenticated queue and official sync with backfill=1; two ID-based passes and zero failures are required before cutover, because incremental windows cannot recover old deals.
- Backfill updates existing leads only by additive history, with optimistic concurrency; native notes, activities and proposals are never replaced, and raw provider notes/files/proposals are archived per deal to preserve details.
