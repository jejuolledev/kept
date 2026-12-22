# Kept

**Kept finds the promises support agents make in Jira comments ("I'll send the corrected invoice by Thursday"), puts a deadline on each one in the agent's own time zone, and nudges them before the customer has to chase.**

For support agents and support leads on Jira Service Management. SLAs measure whether someone replied; they do not see what the reply promised. Kept tracks those promises inside Jira, and no data leaves Atlassian.

![The Promises panel on a Jira Service Management ticket, with one promise open and one marked Kept](docs/img/live_kept.png)
*Kept on a Forge development site: the agent's two promises, one already marked Kept by a later comment. More screenshots: [panel](docs/img/live_panel.png), [Promise board](docs/img/live_board.png), [Promise Keeper in Rovo chat](docs/img/live_rovo.png).*

## What it does

| When | Kept |
|---|---|
| An agent posts a comment or internal note | Reads it with Forge LLM, finds each promise, quotes the exact words, and sets a due date from the agent's Jira time zone ("by Thursday" for an agent in Berlin is Thursday 17:00 Berlin time). Customer comments are skipped without calling the model. |
| The same agent comments again | Checks whether the new comment delivers any open promise ("Attached is the corrected invoice") and marks it **Kept** with the evidence quote. |
| Within 2 hours of a deadline (hourly check), and once after it | Posts one internal note that @mentions the agent (Jira Service Management projects only, since only JSM has internal notes). At most one of each per promise, and no late note more than a day after the deadline. |
| Anyone opens the ticket | The **Promises** issue panel lists every promise, its status, time left, and **Mark kept** / **Not a promise** buttons. |
| A support lead opens **Apps > Promise board** | All open promises across the team, late ones first, filtered to tickets the viewer is allowed to see. |
| Someone asks Rovo | The **Promise Keeper** agent answers "What should I deal with first?" or "What is late across the team?", and handles a promise that is going to be missed (next section). |

## When a promise is going to be missed: one sentence to Rovo

The panel can mark a promise kept. It cannot move a deadline or write to the customer, and doing both by hand means opening the ticket, working out the new date, typing an apology and remembering to fix the tracker. With the agent it is one sentence:

> **I can't make the export for Priya today, move it to tomorrow 10am and tell her.**

1. Promise Keeper looks through your open promises and finds the one this is about (`list-open-promises` returns the quote, the ticket title and the customer's name). If two could match, it asks.
2. It calls `preview-reschedule`. A fixed parser in the app reads "tomorrow 10am" in the time zone of the person who made the promise and returns the exact new deadline, so the model does no date arithmetic. Nothing is saved yet.
3. It shows you the original quote, the old and new deadline, and a two or three sentence draft for the customer, and asks before doing anything.
4. When you say yes, `reschedule-promise` moves the deadline, records the old one with who moved it and why, and re-arms the two reminders. `post-customer-update` posts the approved text on the ticket as you (a public comment on Jira Service Management).

The panel and the board then show a small line under the promise: "Rescheduled from Dec 22, 21:35 by Sam Park".

What the code guarantees, whatever the model does:

- The new deadline comes from a fixed parser (`src/core/reschedule.js`): ISO dates, today/tomorrow, weekdays, "Dec 23", clock times, "in 3 hours". It must be in the future and within 120 days. Anything it cannot read is refused with the current local time and the format to use.
- Both write actions check, as the calling user, that the user can open the issue. Kept and "not a promise" items cannot be moved.
- The update is posted with the user's own Jira identity (`asUser`). If the call arrives without a user behind it (HTTP 401), the app posts it and adds "Sent by <name> via Kept". If Jira refuses the user (403), nothing is posted.
- The comment trigger would normally read that update and find "I'll send it tomorrow at 10" as a second promise. Kept marks the comment it just posted as already read, and also matches the text and author for 15 minutes in case the trigger arrives first. An update that is not about a tracked promise is read like any other comment.
- The agent's instructions say never to send text the user has not approved, but that part is a prompt and not code. Rovo decides when to call an action.

`rovo:mcp` exposes five of the seven actions to outside AI clients: the three it had (list, get, mark kept) plus `preview-reschedule` and `reschedule-promise`, which only change Kept's own records and can be undone by moving the deadline again. `post-customer-update` is left out on purpose: it writes to a customer, and an outside client gives us no way to make sure a person read the text first.

## Accuracy on held-out comments

We wrote 130 support comments by hand with the expected promises and due dates (30 for tuning, 100 held out) plus 40 "did this comment deliver the promise?" cases. The prompt was frozen in commit `4caa915` before the held-out set was run once.

Forge LLM can only be called from inside a deployed app, so these numbers come from sending **the same messages** to a stand-in model (`gpt-4.1-mini`, temperature 0, JSON response mode, which Forge LLM does not have; the app parses loose JSON instead) and running **the same validation code**. They are not a measurement of the deployed app. What we saw on the deployed app is under "Status and limits".

| Held-out set | Kept (stand-in model) | Rules only (regex baseline) |
|---|---|---|
| Comments classified correctly (has a promise or not), of 100 | **98** | 91 |
| Promises found, of 57 | **56** | 39 |
| Extra promises reported that were not in the labels | 5 | 3 |
| Due date exactly right, of 57 promises | **53** | 25 |
| "Did this comment deliver it?" cases fully right, of 40 | **38** (no false "kept") | not attempted |

Where it still goes wrong (item ids in `eval/out/result_test.json`): "I check with the movers today and I write you tomorrow" was read as one promise instead of two; "tell me and I'll regenerate it" (an offer, not a promise) was counted; "a corrected invoice will follow once finance signs off" got Monday's date instead of none. Some of the 5 extra promises are disagreements about whether "re-run the job and close this" is one promise or two. Two runs at temperature 0 (at the frozen commit and at the final commit) gave the same totals; one item, "early next week" said on a Friday, was wrong in the first run and right in the second.

Run it yourself (Node 22 or later):

```bash
npm install            # npm audit warnings come from the Forge CLI dev dependency
npm test               # 32 unit tests, no network
npm run check          # Atlassian's manifest validator + Forge linters, no login needed
npm run eval:baseline  # rules baseline on the held-out set, no network
OPENAI_API_KEY=... npm run eval         # stand-in model, about $0.04 (any OpenAI API key)
OPENAI_API_KEY=... npm run eval:fulfil  # about $0.01
```

Each eval prints a one-line summary and writes the full result to `eval/out/` (`missIds` lists the items that were not fully right). Node 26 prints a harmless "Reparsing as ES module" warning.

## What the model does and what the code checks

A rules baseline that looks for "I'll / we will" and a few date words is in `eval/baseline.mjs`. It finds 39 of 57 promises and gets 25 due dates right, missing everyday phrasing such as "we'll have it sorted early next week", "once the carrier replies I'll update you" and "tmrw". The model reads the comment, and the code rejects anything it cannot check:

- every promise must quote words that are really in the comment (text inside code blocks does not count),
- due dates must be between today and 120 days out, computed from a calendar the code gives the model, then converted to an instant in the agent's time zone,
- a promise is only marked kept if the evidence sentence is really in the new comment.

## Install (judges)

1. Open the installation link from the Devpost submission and install Kept on your Jira site (Jira or Jira Service Management, with Rovo enabled for the agent).
2. Approve the scopes: read and write Jira work (read comments, add the reminder note), read users (time zone) and app storage.
3. On any ticket, add a comment as yourself (any licensed user counts as an agent, even the reporter; only portal customers are skipped), for example: `Thanks Dana, I'll send the corrected invoice by Thursday and confirm the credit note number tomorrow.` Open the **Promises** panel on that ticket (issue view, apps button) and reload it after a moment: it shows two promises with deadlines. The trigger runs after Jira saves the comment.
4. Add a second comment: `Attached is the corrected invoice.` The first promise turns **Kept**.
5. Open **Apps > Promise board**, or ask Rovo Chat "@Promise Keeper what is late across the team?"
6. In Rovo Chat with Promise Keeper: `I can't confirm the credit note number tomorrow, move it to Friday 3pm and tell the customer.` It shows the quote, the new deadline and a draft, and waits for your yes. Afterwards the panel shows "Rescheduled from ..." and the ticket has your update.
7. Tickets with older comments: click **Read existing comments** in the panel. Kept reads them in the background (a Forge queue) and lists what it finds; promises whose deadline already passed are shown without sending reminders.

No configuration, API keys, or outside services are needed. Rovo must be enabled on the site for the Promise Keeper agent; the panel, board and reminders work without it.

### Install from source (developers)

The Forge CLI needs Node 22.23.4+, 24.22.1+ or 26.12.1+.

```bash
npm install
npx forge login                 # Atlassian email + API token
npx forge site provision        # free development site with Jira, JSM and Rovo
npx forge register              # gives the app its own id in manifest.yml
npx forge deploy
npx forge install --demo-site
```

## How it is built

```
comment created ─► trigger (avi:jira:commented:issue)
                     ├─ customer? skip
                     ├─ open promises by this agent? ─► Forge LLM: delivered? ─► mark kept (evidence checked)
                     └─ Forge LLM: find promises ─► check quotes and dates ─► Forge KVS
hourly scheduled trigger ─► due within 2h / late ─► one internal note each (@agent)
jira:issuePanel + jira:globalPage (UI Kit) ─► resolver ─► only tickets the viewer can open (bulk fetch as user)
"Read existing comments" / scan action ─► Forge queue ─► consumer (10 min timeout) ─► same pipeline, no reminders for past deadlines
rovo:agent "Promise Keeper" ─► 7 actions (4 read or queue, mark kept, move a deadline, post a customer update)
rovo:mcp ─► 5 of them (not the customer update)
```

- `src/core/` plain functions (dates, extraction prompt and checks, fulfilment, status, rescheduling, pipeline) with unit tests in `test/`.
- `src/forge/` the only code that touches Forge APIs: Jira REST, KVS, Forge LLM.
- `src/frontend/` UI Kit panel and board.
- `manifest.yml` trigger, scheduled trigger, issue panel, global page, `rovo:agent`, 7 `action` modules, `rovo:mcp`, `llm`, and a queue `consumer` for backfills.
- `scripts/validate-manifest.cjs` and `scripts/forge-lint-offline.cjs` run Atlassian's own manifest validator and Forge linters without logging in. Both pass with 0 errors.

**Runs on Atlassian:** no `external` fetch permissions, no remotes. Storage is Forge KVS and the model is Forge LLM.

**Permissions:** the panel, board and Rovo actions only return promises on tickets the current user can open (checked with Jira's bulk issue fetch as that user). Changing a promise needs the same access. Comments restricted to a role or group are never read, so their text cannot appear anywhere in Kept. Promises from JSM internal notes are shown to anyone who can open the ticket. If a user's time zone is hidden by their profile settings, Kept uses UTC for that user and logs it.

## Status and limits

- Deployed to Forge (development and production environments) and installed on a Forge development site, where the screenshots above were taken. On that site we posted nine agent comments by hand with Forge LLM doing the reading: six of seven comments produced the promises we expected (the miss was "I'll send you the export file myself within 90 minutes, and our engineers will ship the fix by next Wednesday", which produced none), and both "here it is" comments marked the right promise Kept. Nine comments is a smoke test and not an accuracy figure. We also ran the reschedule flow once in Rovo Chat on that site: one sentence about the TALLY-3 promise produced the quote, the old and new deadline and a draft, Rovo showed its confirmation card for the two write actions, and afterwards the panel showed the new deadline with the "Rescheduled from" line, the update was on the ticket as a public comment under the agent's own name, and the promise count stayed at one. Asked to move it to yesterday, it refused.
- Forge LLM bills the app developer per call. Kept makes at most two short calls per agent comment and none for customer comments.
- Due times default to 17:00 in the agent's time zone when only a day is given. A deadline that would already be past when the comment is written ("today" at 7 pm) moves to the end of that day, or 2 hours later if that is sooner than 2 hours away.
- The stand-in model ran at temperature 0; the Forge LLM model used here (`claude-haiku-5-5`) does not accept a temperature setting.
- The reschedule and customer-update actions were added on the last day. They are covered by unit tests with fakes and deployed to both environments.
- The deadline parser is small on purpose. "End of next week" or "after the holidays" is refused and the agent asks for a date.
- Edited comments are not re-read yet; only new comments are.
- Promises without any time ("I'll update you shortly") are tracked as open without a reminder.
- `rovo:mcp` is in Preview; apps that use it must add `app.rovo` metadata for deployments after 2027-01-05.

Built for Codegeist 2026 with Claude Code.

## License

MIT
