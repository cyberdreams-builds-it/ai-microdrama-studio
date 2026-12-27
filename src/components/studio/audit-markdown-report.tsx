"use client";

import * as React from "react";
import ReactMarkdown from "react-markdown";
import type { Components } from "react-markdown";
import rehypeRaw from "rehype-raw";
import remarkGfm from "remark-gfm";

/**
 * Strips trailing conversational chat footers (e.g., `---` followed by
 * `**Next Step:** ...` or polite sign-offs) from Stage 1 Audit output.
 */
export function sanitizeAuditMarkdown(raw: string): string {
  if (!raw) return "";
  let cleaned = raw.replace(/\r\n/g, "\n").trim();

  // Repeatedly strip trailing divider + conversational footer blocks
  const footerAfterRuleRe =
    /\n+(?:---|\*\*\*|___)\s*\n+\s*(?:\*\*|__)?(?:next\s+steps?|would you like|let me know|ready to|shall i|if you(?:'|’)?d like|hope this helps|happy to|want me to)\b[\s\S]*$/i;
  while (footerAfterRuleRe.test(cleaned)) {
    cleaned = cleaned.replace(footerAfterRuleRe, "").trim();
  }

  // Strip standalone trailing conversational paragraphs without a preceding rule
  const trailingChatParaRe =
    /\n{1,3}(?:\*\*|__)?(?:next\s+steps?|would you like|let me know|ready to proceed|shall i proceed|if you(?:'|’)?d like|hope this helps)\b[^\n]*(?:\n[^\n#|-]*)*$/i;
  if (trailingChatParaRe.test(cleaned)) {
    cleaned = cleaned.replace(trailingChatParaRe, "").trim();
  }

  // Strip any dangling horizontal rule at the very end
  cleaned = cleaned.replace(/\n+(?:---|\*\*\*|___)\s*$/, "").trim();

  return cleaned;
}

/**
 * Splits sanitized Markdown into section cards at `## ` headings (or `### `
 * headings if no `## ` exists), keeping fenced code blocks intact.
 */
export function splitMarkdownIntoSections(md: string): string[] {
  const text = sanitizeAuditMarkdown(md);
  if (!text) return [];

  const lines = text.split("\n");
  let hasH2 = false;
  let inFence = false;
  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (!inFence && /^##\s+/.test(line)) {
      hasH2 = true;
      break;
    }
  }

  const headingRe = hasH2 ? /^##\s+/ : /^###\s+/;
  const sections: string[] = [];
  let buffer: string[] = [];
  inFence = false;

  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      inFence = !inFence;
      buffer.push(line);
      continue;
    }

    if (!inFence && headingRe.test(line)) {
      const prev = buffer
        .join("\n")
        .replace(/\n+(?:---|\*\*\*|___)\s*$/, "")
        .trim();
      if (prev) {
        sections.push(prev);
      }
      buffer = [line];
    } else {
      buffer.push(line);
    }
  }

  const tail = buffer
    .join("\n")
    .replace(/\n+(?:---|\*\*\*|___)\s*$/, "")
    .trim();
  if (tail) {
    sections.push(tail);
  }

  return sections.length > 0 ? sections : [text];
}

const STUDIO_MARKDOWN_COMPONENTS: Components = {
  h1: ({ children }) => (
    <h1 className="border-b border-slate-700/50 pb-2 text-lg font-semibold tracking-tight text-slate-100">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="flex items-center gap-2 border-b border-slate-700/50 pb-2.5 text-base font-semibold tracking-tight text-[#f1f5f9]">
      <span
        aria-hidden="true"
        className="h-3.5 w-1 shrink-0 rounded-full bg-blue-400/80"
      />
      <span>{children}</span>
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="pt-2 text-sm font-semibold tracking-tight text-blue-200">
      {children}
    </h3>
  ),
  h4: ({ children }) => (
    <h4 className="pt-1 text-xs font-semibold uppercase tracking-wider text-slate-300">
      {children}
    </h4>
  ),
  p: ({ children }) => (
    <p className="text-[13px] leading-relaxed text-slate-300">{children}</p>
  ),
  strong: ({ children }) => (
    <strong className="font-semibold text-slate-100">{children}</strong>
  ),
  em: ({ children }) => <em className="italic text-slate-200">{children}</em>,
  ul: ({ children }) => (
    <ul className="list-disc space-y-1.5 pl-5 text-[13px] leading-relaxed text-slate-300 marker:text-blue-400/80">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="list-decimal space-y-1.5 pl-5 text-[13px] leading-relaxed text-slate-300 marker:text-blue-400/80">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="rounded-r-lg border-l-2 border-blue-400/50 bg-slate-900/60 py-2 pl-3.5 pr-3 text-xs leading-relaxed text-slate-300">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-3 border-slate-700/40" />,
  br: () => <br className="block" />,
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto rounded-lg border border-slate-700/40">
      <table className="w-full border-collapse text-left text-xs">
        {children}
      </table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="bg-slate-800/70 text-[11px] font-semibold uppercase tracking-wider text-slate-200">
      {children}
    </thead>
  ),
  tbody: ({ children }) => (
    <tbody className="divide-y divide-slate-800 bg-slate-950/30">
      {children}
    </tbody>
  ),
  tr: ({ children }) => (
    <tr className="transition-colors hover:bg-slate-800/30">{children}</tr>
  ),
  th: ({ children }) => (
    <th className="px-4 py-3 text-left font-semibold text-slate-100 whitespace-nowrap">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="px-4 py-3 text-left align-top leading-relaxed text-slate-300">
      {children}
    </td>
  ),
  code: ({ children, className }) => {
    const isBlock = Boolean(className?.includes("language-"));
    if (isBlock) {
      return (
        <code className="block overflow-x-auto rounded-lg border border-slate-700/40 bg-[#050811]/80 p-3 font-mono text-xs text-slate-200">
          {children}
        </code>
      );
    }
    return (
      <code className="rounded bg-slate-800/80 px-1.5 py-0.5 font-mono text-[11px] text-blue-200">
        {children}
      </code>
    );
  },
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-blue-300 underline decoration-blue-400/40 underline-offset-2 hover:text-blue-200"
    >
      {children}
    </a>
  ),
};

export function AuditMarkdownReport({ markdown }: { markdown: string }) {
  const sections = React.useMemo(
    () => splitMarkdownIntoSections(markdown),
    [markdown]
  );

  if (sections.length === 0) {
    return (
      <div className="rounded-xl border border-slate-700/40 bg-slate-900/50 p-6 text-center text-xs text-slate-400">
        No adaptation audit generated yet.
      </div>
    );
  }

  return (
    <div className="space-y-4 font-sans">
      {sections.map((section, idx) => (
        <section
          key={idx}
          className="space-y-3 rounded-xl border border-slate-700/40 bg-slate-900/50 p-5"
        >
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            rehypePlugins={[rehypeRaw]}
            components={STUDIO_MARKDOWN_COMPONENTS}
          >
            {section}
          </ReactMarkdown>
        </section>
      ))}
    </div>
  );
}
