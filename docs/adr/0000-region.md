# ADR-0000: Azure region

- Status: accepted
- Date: 2026-12-11
- Deciders: Pavel Shulgat

## Context

All data and processing stay in the EU. Functions run on the Flex Consumption plan, which is only offered in some regions. Static Web Apps, Storage, SQL and the k6 VM must be in the same region as the Function App.

## Options

1. West Europe (NL), if Flex Consumption is offered there.
2. North Europe (IE).
3. Sweden Central.

## Decision

Sweden Central. West Europe offers Flex Consumption, but our Azure for Students subscription refuses resources there (policy RequestDisallowedByAzure: only a fixed list of regions is allowed). Sweden Central is allowed by the policy and offers Flex Consumption.

Result: region = swedencentral, checked on 2026-12-11, by Pavel Shulgat.

## Consequences

Data stays in the EU, but not in the Netherlands. The report says "EU region (Sweden Central)" instead of "West Europe". For production, a subscription without this policy can use West Europe.

## Evidence

Output of the command above, saved in `docs/architecture/region-check.txt`.
