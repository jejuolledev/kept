# Kept: demo video script (2:40, limit is under 5:00)

Rules checked into shots: shows the app working end to end on Jira (shot 3 to 7), names the category and bonus (shot 9), no copyrighted music (use no music or a royalty-free track you made), upload to YouTube as Public.

Record on the Forge development site (`forge site provision`) after `forge install --demo-site`. Use real comments typed live, no edited data. Narration is the voice-over text.

| # | Time | Seconds | Screen | Voice-over |
|---|---|---|---|---|
| 1 | 0:00 | 10 | A JSM ticket. An agent's comment from three days ago is highlighted: "I'll send you the corrected invoice by Thursday." Then the customer's newer reply: "Any news? It's Monday." | "Three days ago this agent promised a corrected invoice by Thursday. Nobody tracked it. The customer had to chase." |
| 2 | 0:10 | 15 | Same ticket, the SLA timer is green. | "The SLA clock says everything is fine, because SLAs count replies, not promises. The promises customers remember live in free text, and nothing in Jira reads them. Kept does." |
| 3 | 0:25 | 30 | Agent (Berlin time zone in profile) types: "Thanks Dana, I'll send the corrected invoice by Thursday and confirm the credit note number tomorrow." Save. Open the Promises panel. | "I write a normal reply. Kept reads it with Forge LLM and finds two promises, quotes my exact words, and sets each deadline in my own time zone: Thursday and tomorrow, 5 pm Berlin." |
| 4 | 0:55 | 15 | Customer comment: "I'll send the PO number tomorrow." Panel unchanged. | "Customers make promises too, but those are not ours to keep. Customer comments are skipped without calling the model." |
| 5 | 1:10 | 20 | Agent comments: "Attached is the corrected invoice." Panel: first promise turns Kept with the evidence quote. | "When I deliver, Kept checks my new comment against my open promises and marks the invoice as kept, with the sentence that proves it. The credit note promise stays open." |
| 6 | 1:30 | 20 | Internal note from Kept: "@Lena Kept: Lena promised ... This is due within 2 hours." (prepared by setting a promise due within 2 hours, then letting the hourly sweep run) | "Two hours before a deadline, Kept leaves one internal note and mentions me. After the deadline, one more. Never a stream of pings." |
| 7 | 1:50 | 25 | Apps > Promise board, Whole team tab, late items at the top. Then Rovo Chat: "@Promise Keeper what is late across the team?" and the answer with quotes and ticket keys. | "My lead sees every open promise across the team, late ones first, only on tickets they can open. And in Rovo, Promise Keeper answers the same question in plain words. The same actions are exposed through rovo:mcp, so other AI tools can ask too." |
| 8 | 2:15 | 15 | README table of measured numbers. | "We measured it on 100 hand-labelled comments it was never tuned on, with a stand-in model before deployment: 56 of 57 promises found and 53 due dates exactly right, against 39 and 25 for keyword rules." Update this line with the Forge LLM re-run numbers if they differ. |
| 9 | 2:30 | 10 | Logo screen: "Kept. Promises in comments, kept." Category: Apps for Business Teams. Bonus: Best Agents (rovo:agent + actions, also rovo:mcp). Runs on Atlassian: Forge LLM + Forge storage. | "Kept. Built on Forge for Business Teams, runs entirely on Atlassian." |

Total: 160 seconds.

First 10 seconds test: the viewer sees a real broken promise and a customer chasing before any product name appears.
