import { Fragment, type ReactNode } from 'react';

/**
 * Card text is Discord markdown. The dashboard shows the parts that matter as they look in
 * Discord: "> quotes", **bold**, [label](https://…) links and bare links. Everything else is text.
 */
export function RichText({ text, className }: { text: string; className?: string }) {
  return (
    <div className={className}>
      {text.split('\n').map((line, i) => {
        const quoted = line.startsWith('> ');
        const body = inline(quoted ? line.slice(2) : line);
        if (quoted) {
          return (
            <p key={i} className="border-l-2 border-border-strong pl-3 text-fg-2">
              {body}
            </p>
          );
        }
        return line.trim() ? <p key={i}>{body}</p> : <br key={i} />;
      })}
    </div>
  );
}

// A [label](url) link keeps its label even when the URL has a stray space in it.
const TOKEN = /\[([^\]]+)\]\((https?:\/\/[^)]+)\)|\*\*([^*]+)\*\*|(https?:\/\/[^\s<>)]+)/g;

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    out.push(text.slice(last, m.index));
    const [, label, href, bold, bare] = m;
    if (bold) out.push(<strong key={m.index}>{bold}</strong>);
    else {
      out.push(
        <a key={m.index} className="text-accent hover:underline" href={(href ?? bare).replaceAll(' ', '%20')} target="_blank" rel="noreferrer">
          {label ?? bare}
        </a>,
      );
    }
    last = (m.index ?? 0) + m[0].length;
  }
  out.push(text.slice(last));
  return out.map((part, i) => (typeof part === 'string' ? <Fragment key={`t${i}`}>{part}</Fragment> : part));
}
