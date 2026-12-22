import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, ButtonGroup, EmptyState, Inline, Lozenge, SectionMessage, Spinner, Stack, Text, Strong, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { LABEL, APPEARANCE, dueNow, dueWhen, movedFrom, summaryLine } from './labels.js';

const quoteStyle = xcss({
  borderLeftWidth: 'border.width.outline',
  borderLeftStyle: 'solid',
  borderLeftColor: 'color.border.bold',
  paddingInlineStart: 'space.150',
});

const lateQuote = xcss({
  borderLeftWidth: 'border.width.outline',
  borderLeftStyle: 'solid',
  borderLeftColor: 'color.border.danger',
  paddingInlineStart: 'space.150',
});

const row = xcss({
  paddingBlock: 'space.150',
  borderBottomWidth: 'border.width',
  borderBottomStyle: 'solid',
  borderBottomColor: 'color.border',
});

function PromiseRow({ p, busy, onSet }) {
  const closed = p.status === 'kept' || p.status === 'dismissed';
  return (
    <Box xcss={row}>
      <Stack space="space.100">
        <Inline spread="space-between" alignBlock="center">
          <Lozenge appearance={APPEARANCE[p.status]} isBold={p.status === 'overdue'}>{LABEL[p.status]}</Lozenge>
          <Text size="small" weight="semibold" color={p.status === 'overdue' ? 'color.text.danger' : 'color.text'}>{dueNow(p)}</Text>
        </Inline>
        <Box xcss={p.status === 'overdue' ? lateQuote : quoteStyle}>
          <Text>“{p.quote}”</Text>
        </Box>
        <Text size="small" color="color.text.subtle">
          {dueWhen(p) ? `${dueWhen(p)}. ` : ''}{p.owner}{p.visibility === 'internal' ? ' in an internal note' : ' to the customer'}: {p.what}
        </Text>
        {movedFrom(p) ? <Text size="small" color="color.text.subtlest">{movedFrom(p)}</Text> : null}
        {p.keptEvidence ? <Text size="small" color="color.text.success">Kept: “{p.keptEvidence}”</Text> : null}
        <ButtonGroup>
          {closed ? (
            <Button spacing="compact" appearance="subtle" isDisabled={busy} onClick={() => onSet(p, 'open')}>Reopen</Button>
          ) : (
            <>
              <Button spacing="compact" appearance={p.status === 'overdue' || p.status === 'due-soon' ? 'primary' : 'default'} isDisabled={busy} onClick={() => onSet(p, 'kept')}>Mark kept</Button>
              <Button spacing="compact" appearance="subtle" isDisabled={busy} onClick={() => onSet(p, 'dismissed')}>Not a promise</Button>
            </>
          )}
        </ButtonGroup>
      </Stack>
    </Box>
  );
}

function App() {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);

  const load = async () => {
    try {
      setData(await invoke('getIssuePromises'));
    } catch (e) {
      setError('Kept could not load the promises on this ticket. Reload the page to try again.');
    }
  };
  useEffect(() => { load(); }, []);

  const onSet = async (p, state) => {
    setBusy(true);
    setError(null);
    try {
      const r = await invoke('setState', { issueKey: p.issueKey, id: p.id, state });
      if (!r?.ok) setError(r?.error || 'That change was not saved.');
      await load();
    } catch (e) {
      setError('That change was not saved. Reload the page and try again.');
    } finally {
      setBusy(false);
    }
  };

  const rescan = async () => {
    setBusy(true);
    setNote(null);
    try {
      const r = await invoke('rescanIssue');
      setNote(r?.ok ? 'Kept is reading the existing comments in the background. Reload this panel in a minute to see what it found.' : 'Kept could not start reading the comments on this ticket.');
      await load();
    } catch (e) {
      setNote('Kept could not start reading the comments on this ticket.');
    } finally {
      setBusy(false);
    }
  };

  if (!data && !error) return <Spinner label="Loading promises" />;
  const promises = data?.promises || [];
  return (
    <Stack space="space.100">
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      {note ? <SectionMessage appearance="information"><Text>{note}</Text></SectionMessage> : null}
      {promises.length === 0 ? (
        <EmptyState
          header="No promises on this ticket yet"
          description="When someone on your team writes a comment like “I'll send the revised quote by Friday”, Kept lists it here with its deadline and reminds them before it is due."
          primaryAction={<Button isDisabled={busy} onClick={rescan}>Read existing comments</Button>}
        />
      ) : (
        <>
          <Text><Strong>{summaryLine(promises)}</Strong></Text>
          {promises.map((p) => <PromiseRow key={p.id} p={p} busy={busy} onSet={onSet} />)}
          <Inline>
            <Button appearance="subtle" spacing="compact" isDisabled={busy} onClick={rescan}>Read existing comments again</Button>
          </Inline>
        </>
      )}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
