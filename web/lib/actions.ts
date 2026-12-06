/**
 * Card actions that need text before they run. Mirrors MODAL_ACTIONS in
 * server/src/core/actions.ts; keep the two in sync.
 */
export const MODAL_ACTIONS: Record<string, { title: string; inputs: { id: string; label: string; long: boolean }[] }> = {
  answer: { title: 'Answer the question', inputs: [{ id: 'text', label: 'Your answer (posted as the team)', long: true }] },
  save: { title: "Save the answer, don't reply", inputs: [{ id: 'text', label: 'The answer (saved, not posted)', long: true }] },
  edit_create: {
    title: 'Edit & create issue',
    inputs: [
      { id: 'title', label: 'Issue title', long: false },
      { id: 'body', label: 'Extra context (optional)', long: true },
    ],
  },
  link: { title: 'Link an existing issue', inputs: [{ id: 'ref', label: 'Issue URL or ID (LIN-123, #45)', long: false }] },
  edit: { title: 'Edit the reply', inputs: [{ id: 'text', label: 'Reply text', long: true }] },
  rewrite: { title: 'Write the fact', inputs: [{ id: 'text', label: 'The fact, in a sentence or two', long: true }] },
  done: { title: 'Mark it done', inputs: [{ id: 'outcome', label: 'What was done (sent to everyone who asked)', long: true }] },
  decline: { title: 'Decline', inputs: [{ id: 'reason', label: 'Reason, sent to everyone who asked; empty tells nobody (optional)', long: true }] },
};

/** `<cardId>:<action>` → action. */
export function actionOf(customId: string): string {
  return customId.slice(customId.indexOf(':') + 1);
}
