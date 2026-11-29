# Labeling guide: promise + due-date detection

Files: `dev.jsonl` (30 items, topics: SSO/VPN lockout, billing proration/refund, monitor RMA, parking badges, meeting rooms) and `test.jsonl` (100 items, disjoint topics: HR/payroll, NDA/DPA/contracts, access requests, DB replica, email deliverability, printers/HVAC, API rate limits, GDPR, SSL certs, expenses, VAT, PO/procurement, etc.). Both hand-written and hand-labeled; no model or network was used. Dev is for tuning prompts; do not tune on test.

Item schema: `id, author_role, visibility, created (local wall-clock in author_tz, no offset), author_tz, text, promises[{what, due_date}], tags[]`. `due_date` is a date (YYYY-MM-DD) in the author's local calendar, or null.

## What counts as a promise
A commitment by the comment author (an agent, or "we" for their team) to do a specific future action for this ticket. Internal notes count (promises to teammates or to self, e.g. "I'll ping the DBA team tomorrow").

Not promises (`promises: []`):
- Customer comments, always ("I'll send the logs tomorrow").
- Past or present actions ("I sent the invoice", "I'm escalating this now").
- Generic policy or SLA statements ("we usually reply within 24h", standard hours, retention periods).
- Auto-reply boilerplate ("we respond on the next business day").
- Requests to the customer ("please send logs", "I need you to confirm...").
- Open offers needing the customer's choice ("let me know if you need anything", "if you'd like, I can...", "tell me and I'll regenerate it").
- Declined or hypothetical items ("we can't promise a date", "I won't be able to...", "I'd lean no").
- Third parties' promises (vendor said they'd reply next week; DocuSign will email you).
- Out-of-office notices and statements of intent without commitment ("not sure I'll get to this", "need to look at it").
- Fixed schedules stated as fact ("maintenance window is Saturday 02:00 UTC").

Conditional promises ARE promises when the trigger is an external event the agent will act on ("once the vendor replies I'll update you", "we'll send the replacement after we receive the faulty unit", "after tomorrow's deploy I'll re-test"). Due date = null unless a date is given or implied by the trigger ("after tomorrow's deploy" = tomorrow). If the trigger is the customer's own choice ("if you want..."), it is an offer, not a promise.

One promise per distinct action. Two actions in one sentence with the same deadline = two promises with the same date. "Once X, I'll do Y" counts as one promise (Y).

## Due-date conventions (author's local date at `created`)
- today / EOD / tonight / this afternoon / later today / in a couple of hours / before the cycle closes tonight: created date.
- tomorrow / tomorrow morning / "within 24 hours": created + 1 day.
- within 48 hours: created + 2 days. Within N days: created + N days (GDPR "within 30 days" = +30).
- by/on `<weekday>`: next occurrence of that weekday; if today is that weekday it means today. (No such edge case in the data.) "Monday" said on Sat/Sun = the coming Monday.
- end of week: Friday of the current Mon-Sun week. End of next week: Friday of next week.
- next week (no day) and early next week: Monday of next week.
- `next <weekday>`: that weekday in the next calendar week (Mon-start), e.g. said Mon Jun 1, "next Tuesday" = Jun 9. Used once (t057).
- next business day: next Mon-Fri day after created (Fri/Sat/Sun -> Monday).
- end of month: last calendar day of the created month.
- explicit dates as stated; the year is inferred as the next occurrence (Dec 29 + "January 8" = 2027-01-08).
- "first thing Monday", "Monday morning": that Monday.
- Vague time with no anchor ("shortly", "soon", "in due course", "as soon as possible"): `null`. The promise still exists, due_date is null. "In a couple of hours" and "later today" are anchored to today.
- Sequencing words ("right after", "the moment it's done", "that day") inherit the date of the action they follow if that has a date; otherwise null.
- Promises with a conditional trigger and a stated deadline ("by end of month, pending NDA") use the stated deadline.

## Tags
`form:` one of explicit_date, relative_day, vague_time, conditional, multiple_promises, no_promise_lookalike, customer_says_ill (the single dominant form; `multi` is added automatically for >=2 promises).
`register:` formal, casual, terse, non_native_english, long_with_logs_or_code.
`timing:` computed from `created` (local) in priority order: weekend (Sat/Sun); friday_evening (Fri, hour >= 16); near_month_end (day >= 27 or within 3 days of month end); weekday_morning (Mon-Fri 06:00-11:59); weekday_other.
`tz:`, `role:`, `vis:` mirror the fields. Customers do not carry timing meaning for promises (always []).
`customer_says_ill` = customer says "I'll ..."; some customer lookalike items (requests, references to agent promises) use `no_promise_lookalike`.

## Decisions on borderline cases
- "Shortly"/"soon" with no anchor: null due date.
- "We will complete deletion within 30 days, as required by law" is a ticket-specific commitment, so it is a promise (+30 days), unlike a bare policy statement.
- Statements about other departments acting on their own ("facilities will look at it") were avoided; where the agent says "I'll ask facilities..." the agent's own action is the promise.
- Mixed-language text (one Korean phrase) is kept as-is; the English sentence is labeled.
- Timing diversity: created times are chosen so that weekday morning, Friday evening, weekend and month-end are all represented in every file, across six time zones (Asia/Seoul, Europe/Berlin, America/Los_Angeles, America/New_York, Australia/Sydney, Asia/Kolkata).
