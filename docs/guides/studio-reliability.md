# Publishing changes and recovering work in Studio

## Review a publication

Open the designer and review the draft before publishing. A presentation-only
change, such as a field label, refreshes the catalog without changing record
versions. Pending edits keep their base version. An actual concurrent edit
still produces a conflict.

A data migration shows how many records will sync again and which fields have
different values. The rewrite count can exceed the number of records with
changed values. Review validation errors before continuing.

Editors with workflow visibility also see a count of enabled, published
native workflows that listen for updates to this collection. The first ten
are listed by name with their watched fields. A missing watched field needs
attention before the next ordinary edit. A workflow that watches all fields
can still have other conditions. The list describes active listeners, without
predicting a run or exposing steps, credentials or record contents.

When listeners are present, review the warnings and confirm the publication.
Studio refreshes the preview on confirmation and requests another review if
the displayed impact changes. This also applies when the last visible
listener is disabled or you lose permission to see it. Studio only shows
workflow details that are still accessible. Schema migration and restoration preserve
record history without sending automatic update events to native workflows
or Savia Flows. The next ordinary change uses the current published rules.
Existing queued work is unchanged.

See [local replicas and rollout](../local-first-collections.md#deployment-and-validation)
for the required database changes.

## Apply a saved filter

Choose a field before its operator. Toggle filters send the displayed Yes or
No as a boolean. Opening a legacy view converts the former empty string for
toggle equality or inequality to false. Explicit nulls and lists retain their
meaning. Number comparisons need a value, including zero when appropriate.
Use the empty operator to look for missing values.

## Recover a spreadsheet import

The collection creation wizard reports rejected, skipped and oversized rows
with their original one-based Excel rows or CSV starting lines. Quoted line
breaks and blank rows count toward these positions. Review the original
values, correct the affected rows and select which ones to retry. Confirmed
successes stay out of subsequent batches. Download the error report before
leaving the wizard. It includes row numbers, reasons and values as a UTF-8
CSV with spreadsheet formula prefixes escaped.

If the connection drops, resume in the open wizard. A retry of an uncertain
commit uses the identical CSV and import ID. Studio verifies that the reply
identifies the batch, accounts for every row exactly once and agrees with
the totals before advancing. A new batch of corrected rows gets its own ID.
The checkpoint lives in memory. After closing or reloading the wizard, check
the collection before starting another import.

## Interpret task due dates

A due date is a calendar date in the form `YYYY-MM-DD`. A task due today
becomes overdue on the following calendar day. Studio and My Day use the
browser's time zone and refresh at the day boundary and on return to the tab.
A [plugin task contribution](plugin-my-day-tasks.md) may specify a business
time zone. Existing procurement tasks retain the Bogotá calendar.

The task list accepts a validated IANA `timeZone` for counts and overdue
filters. Callers that omit it retain UTC behavior. Background automations
default to UTC unless an explicit time zone is supplied. Day offsets advance
calendar days across daylight-saving changes. Meeting timestamps are unchanged.

## Related operations

- [Export current configuration](../solution-packages.md#export-current-configuration)
  captures supported customizations in a new version of a solution.
- [Review a failed collection event](savia-flows.md#collection-delivery-diagnostics)
  covers the limited recovery path and ambiguous results.
- [Sign-in recovery](authentication-loading.md) explains what a retry repeats.
