// Atlassian Document Format -> plain text. Code blocks are kept but marked,
// so the model can see that a stack trace is not a sentence.

export function adfToText(node) {
  if (node == null) return '';
  if (typeof node === 'string') return node;
  const out = [];
  walk(node, out);
  return out.join('').replace(/\n{3,}/g, '\n\n').trim();
}

function walk(node, out) {
  if (!node || typeof node !== 'object') return;
  switch (node.type) {
    case 'text':
      out.push(node.text || '');
      return;
    case 'hardBreak':
      out.push('\n');
      return;
    case 'mention':
      out.push(node.attrs?.text || '@someone');
      return;
    case 'emoji':
      out.push(node.attrs?.text || '');
      return;
    case 'date': {
      const ts = Number(node.attrs?.timestamp);
      if (Number.isFinite(ts)) out.push(new Date(ts).toISOString().slice(0, 10));
      return;
    }
    case 'inlineCard':
      out.push(node.attrs?.url || '');
      return;
    case 'codeBlock':
      out.push('\n[code]\n');
      (node.content || []).forEach((c) => walk(c, out));
      out.push('\n[/code]\n');
      return;
    default:
      break;
  }
  (node.content || []).forEach((c) => walk(c, out));
  if (['paragraph', 'heading', 'listItem', 'blockquote', 'panel'].includes(node.type)) out.push('\n');
}

// Minimal ADF for a reminder comment.
export function textToAdf(paragraphs) {
  return {
    type: 'doc',
    version: 1,
    content: paragraphs.map((p) => ({
      type: 'paragraph',
      content: Array.isArray(p) ? p : [{ type: 'text', text: p }],
    })),
  };
}
