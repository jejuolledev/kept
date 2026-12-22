import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, DynamicTable, EmptyState, Heading, Inline, Link, Lozenge, SectionMessage, Spinner, Stack, Tab, TabList, TabPanel, Tabs, Text, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { LABEL, APPEARANCE, dueNow, dueWhen, movedFrom } from './labels.js';

const page = xcss({ paddingBlock: 'space.300', paddingInline: 'space.400', maxWidth: '1200px' });

const head = {
  cells: [
    { key: 'status', content: 'Status', width: 12 },
    { key: 'quote', content: 'What was said', width: 42 },
    { key: 'ticket', content: 'Ticket', width: 10 },
    { key: 'owner', content: 'Promised by', width: 14 },
    { key: 'due', content: 'Deadline', width: 22 },
  ],
};

function rows(list) {
  return list.map((p) => ({
    key: p.id,
    cells: [
      { key: 'status', content: <Lozenge appearance={APPEARANCE[p.status]} isBold={p.status === 'overdue'}>{LABEL[p.status]}</Lozenge> },
      {
        key: 'quote',
        content: (
          <Stack space="space.050">
            <Text>“{p.quote}”</Text>
            <Text size="small" color="color.text.subtle">{p.what}</Text>
          </Stack>
        ),
      },
      { key: 'ticket', content: <Link href={`/browse/${p.issueKey}`}>{p.issueKey}</Link> },
      { key: 'owner', content: <Text>{p.owner}</Text> },
      {
        key: 'due',
        content: (
          <Stack space="space.050">
            <Text weight="semibold" color={p.status === 'overdue' ? 'color.text.danger' : 'color.text'}>{dueNow(p)}</Text>
            {dueWhen(p) ? <Text size="small" color="color.text.subtle">{dueWhen(p)}</Text> : null}
            {movedFrom(p) ? <Text size="small" color="color.text.subtlest">{movedFrom(p)}</Text> : null}
          </Stack>
        ),
      },
    ],
  }));
}

function Table({ scope }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    invoke('getBoard', { scope })
      .then((r) => setList(r.promises || []))
      .catch(() => setError('Kept could not load promises. Reload the page to try again.'));
  }, [scope]);
  if (error) return <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>;
  if (!list) return <Spinner label="Loading promises" />;
  if (!list.length) {
    return (
      <EmptyState
        header={scope === 'mine' ? 'You have no open promises' : 'Your team has no open promises'}
        description="Promises appear here as soon as someone writes one in a ticket comment, like “I'll call you back tomorrow morning”."
      />
    );
  }
  const late = list.filter((p) => p.status === 'overdue').length;
  return (
    <Stack space="space.200">
      <Text>{late ? `${late} of ${list.length} open promises are late. They are at the top.` : `${list.length} open promises, none late.`}</Text>
      <DynamicTable head={head} rows={rows(list)} rowsPerPage={25} />
    </Stack>
  );
}

function App() {
  return (
    <Box xcss={page}>
      <Stack space="space.300">
        <Inline alignBlock="center" space="space.100">
          <Heading size="large">Promise board</Heading>
        </Inline>
        <Text color="color.text.subtle">Every promise your support team made in a ticket comment that is not kept yet, the most urgent first.</Text>
        <Tabs id="kept-scope">
          <TabList>
            <Tab>Mine</Tab>
            <Tab>Whole team</Tab>
          </TabList>
          <TabPanel><Box xcss={xcss({ paddingBlock: 'space.200' })}><Table scope="mine" /></Box></TabPanel>
          <TabPanel><Box xcss={xcss({ paddingBlock: 'space.200' })}><Table scope="team" /></Box></TabPanel>
        </Tabs>
      </Stack>
    </Box>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
