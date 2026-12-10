# Policy rubric

Agreement: 0x6c1d0c3a8fd4c1f0c0a4b0e0d0a0c0b0a0908070605040302010f0e0d0c0b0a
Rubric hash: 0xcc87f75554f9836549803a5a21db15a71a58990325028fb8fff844ac2cb22657
Compiler: deterministic-stub/1
Model: none
Clauses: 7

Each clause quotes the sentence it came from. The rubric hash is the commitment the registry stores as policyHash.

## c1. mechanical

> The contractor delivers the import pipeline, and the evidence must include pipeline-notes.md.

Settles by: arithmetic on attachments includes "pipeline-notes.md"
Threshold: 1 of 1
Evidence required: files md

## c2. sourced

> The release is published as tag v2.1.0 in etvjay/ledger-import.

Settles by: a verified release.published event from github:etvjay/ledger-import with claims repository == "etvjay/ledger-import", tag includes "v2.1.0"
Threshold: 1 of 1
Evidence required: events release.published

## c3. mechanical

> The evidence must report at least 40 tests passing.

Settles by: arithmetic on metrics.testsPassing >= 40
Threshold: 1 of 1
Evidence required: none declared

## c4. acceptance

> The client accepts the stage 1 handover when the pipeline imports the sample ledger.

Settles by: acceptance by client
Threshold: 1 of 1
Evidence required: none declared

## c5. judgement

> The evidence must address the following risks: row ordering, duplicate accounts, rollback.

Settles by: one verbatim quote per risk for row ordering, duplicate accounts, rollback
Question: Does the evidence address each named risk: row ordering, duplicate accounts, rollback?
Bar: One verbatim quote from the evidence for every named risk; a risk with no quote fails.
Threshold: 3 of 3
Evidence required: none declared

## c6. mechanical

> The evidence must report at least 12 pages of migration notes.

Settles by: arithmetic on metrics.pages >= 12
Threshold: 1 of 1
Evidence required: none declared

## c7. acceptance

> The client accepts the stage 2 handover when the cutover report is delivered.

Settles by: acceptance by client
Threshold: 1 of 1
Evidence required: none declared
