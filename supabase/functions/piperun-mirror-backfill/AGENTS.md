# Historical CRM mirror
- Use the bounded, ticket-authenticated queue and official sync with backfill=1; two ID-based passes and zero failures are required before cutover, because incremental windows cannot recover old deals.
- Backfill updates existing leads only by additive history, with optimistic concurrency; native notes, activities and proposals are never replaced, and raw provider notes/files/proposals are archived per deal to preserve details.
- An old deal saved by the load goes to the FRONT of `piperun_deals_history` and `fn_piperun_mirror_is_backfill` silences 10 side-effect triggers while its queue row is `processing`: otherwise the lead's current status flips, phones get merged and notices go out. Any new trigger on `lia_attendances`/`deals` with side effects needs the same guard.
- A person is matched by deal/person code first, then e-mail or phone with the same full name; company, CNPJ or phone alone never links, because people share them. A blocked match opens a separate record without e-mail.
- 429 costs no attempt and pauses the load 90 s; failures, blocking divergences, listing gaps or uncopied files keep `finished` false.
- Attachments are copied to private bucket `crm-deal-files` under `piperun/{deal}/` through `piperun_file_archive`; a PipeRun URL alone does not survive the switch-off.
