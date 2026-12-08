import { when, type WorkOrderNote } from "./factory-model";

export function WorkOrderNotes({ notes }: { notes?: WorkOrderNote[] }) {
  if (!notes?.length) return null;
  return (
    <details className="assembly-disclosure">
      <summary>工单笔记（{notes.length}）</summary>
      <ol className="live-list">
        {notes.map((note) => (
          <li key={note.id}>
            <small>
              节点 {note.nodeKey} ·{" "}
              {note.revision === 0 ? "初次执行" : `第 ${note.revision} 次修订`}{" "}
              · <time dateTime={note.createdAt}>{when(note.createdAt)}</time>
            </small>
            <p className="live-prose">{note.text}</p>
          </li>
        ))}
      </ol>
    </details>
  );
}
