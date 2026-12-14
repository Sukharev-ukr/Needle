# ADR-0010: Response to a duplicate record

- Status: accepted (refines ADR-0003)
- Date: 2026-12-14
- Deciders: Ihor Sukharev

## Context

The outbox resends a record until it gets a 202 (ADR-0003), so Ingest receives duplicates by design. ADR-0003 dedupes in the database (`UNIQUE (tenant_id, event_id)`), but Ingest only enqueues and does not read the database. The contract must state what a duplicate gets.

## Options

1. 202 for every valid record, duplicate or not; the database stores it once.
2. 409 Conflict for a known `event_id`, which needs a synchronous lookup in Ingest (for example a Table Storage insert per request).
3. 200 for a known `event_id` and 202 for a new one (same lookup as option 2).

## Decision

Option 1. The contract says so explicitly and the API never returns 409.

## Consequences

- No extra store, no extra write per request, no race between the lookup and the queue, and Ingest stays independent of a paused serverless database.
- The tablet's logic is one rule: 202 means delete the local copy.
- We cannot tell the tablet "you already sent this". Duplicates are visible only as unique-key hits in the Processor (counted in App Insights).
- Options 2 and 3 would give the client no new action: it would treat 409 or 200 as success anyway.

## Evidence

Chaos test from ADR-0003: send the same record twice and cut the network mid-POST; expect two 202s and one row. Processor metric `duplicate_events` shows the dedupe count.
