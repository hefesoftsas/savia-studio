# My Day task contributions

A Store plugin can contribute a collection to My Day through its records screen
in `store.json`. The collection must also be declared in the plugin's
`collections` array. Field names and collection names can follow the plugin's
own conventions.

```json
{
  "object": "service_visits",
  "view": "records",
  "dayTask": {
    "titleField": "summary",
    "dueField": "deadline",
    "completedField": "resolved",
    "timeZone": "America/Bogota",
    "completion": "toggle",
    "parent": { "collection": "assets", "field": "asset" }
  }
}
```

The title must be a Textbox or Textarea, the due field a date-only
DateControl, and the completed field a Toggle. These fields must be distinct.
The optional time zone is an IANA identifier. Without it, My Day uses the
browser's local time zone. Date values remain calendar dates.

Omit `completion` for a read-only contribution. The `toggle` action requires
a writable Toggle. My Day only offers completion when the collection permits
updates, the field is writable, and the record has a positive version.
The PATCH contains the declared field and `_version`. A conflict refreshes
the list and leaves the record unchanged until the user retries.

The optional parent must be a collection declared by the same plugin with a
records screen. Its field must be a single Dropdown relation targeting that
collection. The link is shown only when the parent collection is readable and
the record has a valid parent ID.

The host validates declarations during Store import. The authenticated
extension catalog limits metadata to readable collections and fields.
For restricted access, completion is offered only when an unconditional
update grant includes the completion field. The normal record endpoint still
checks authorization and version on every write. No custom URLs, actions or
tenant selectors are accepted.

Existing plugins with the conventional task collection and fields continue
to appear without a declaration. The procurement task screen retains its
Bogotá business day and existing project navigation when the project
collection is readable.
