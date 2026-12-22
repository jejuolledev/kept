# Kept privacy policy

Kept is a Forge app for Jira and Jira Service Management. This page says what it stores and where.

## What Kept reads

- Comments and internal notes that licensed users add to Jira issues on the site where Kept is installed. Comments restricted to a role or group are not read. Comments from portal-only customers are skipped.
- The Jira time zone and display name of the person who wrote the comment.

## What Kept stores

For each promise it finds, Kept stores in Forge storage (Forge KVS, hosted by Atlassian): the issue key, the comment id, the quoted words of the promise, a short description of the action, the due date, the status, and the author's Atlassian account id, display name and time zone.

## Where data goes

- Comment text is sent to Forge LLM, Atlassian's hosted model service, to find promises. 
- Kept has no external network permissions. It sends nothing to servers outside Atlassian, and the developer has no copy of your data.

## Removing data

Use "Not a promise" in the Promises panel to dismiss an entry. To have stored data removed, or with any question, write to jejuolleapps@gmail.com.

Last updated 2026-12-22.
