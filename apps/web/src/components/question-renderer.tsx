"use client";

import React, { useState } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";
import { buildContentBlocksFromQuestion, type ContentBlock } from "@exam/shared";
import { X, ZoomIn } from "lucide-react";

function renderInlineMathAndCode(text: string): React.ReactNode[] {
  // Split on inline math ($...$ or \(...\)) or inline code (`...`)
  const tokenRe = /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$|\\\([\s\S]+?\\\)|`[^`\n]+?`)/g;
  const parts: React.ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIdx) {
      parts.push(text.slice(lastIdx, match.index));
    }
    const tok = match[0];
    if (tok.startsWith("`") && tok.endsWith("`")) {
      parts.push(
        <code key={key++} className="px-1 py-0.5 rounded bg-muted font-mono text-[12px]">
          {tok.slice(1, -1)}
        </code>
      );
    } else {
      const isDisplay = tok.startsWith("$$");
      const latex = tok.startsWith("$$")
        ? tok.slice(2, -2)
        : tok.startsWith("\\(")
        ? tok.slice(2, -2)
        : tok.slice(1, -1);
      const html = katex.renderToString(latex.trim(), {
        throwOnError: false,
        displayMode: isDisplay,
        strict: false,
      });
      parts.push(
        <span
          key={key++}
          className={isDisplay ? "block my-2 overflow-x-auto" : "inline-block align-middle"}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
    }
    lastIdx = match.index + tok.length;
  }

  if (lastIdx < text.length) {
    parts.push(text.slice(lastIdx));
  }
  return parts;
}

export function QuestionRenderer({
  question,
}: {
  question: {
    statement: string;
    contentBlocks?: unknown;
    constraints?: string | null;
    ioFormat?: string | null;
    sqlSchema?: string | null;
    sqlSeedData?: string | null;
  };
}) {
  const [zoomedImg, setZoomedImg] = useState<{ url: string; alt?: string } | null>(null);
  const blocks: ContentBlock[] = buildContentBlocksFromQuestion(question);

  return (
    <div className="space-y-4 text-sm leading-7" data-testid="rich-question-renderer">
      {blocks.map((b, idx) => {
        if (b.type === "heading") {
          return (
            <h4
              key={idx}
              className="font-bold text-xs uppercase tracking-wider text-foreground border-b border-border/60 pb-1.5 pt-2"
            >
              {b.text}
            </h4>
          );
        }

        if (b.type === "paragraph") {
          return (
            <p key={idx} className="whitespace-pre-wrap break-words leading-7 text-foreground/95">
              {renderInlineMathAndCode(b.text)}
            </p>
          );
        }

        if (b.type === "list") {
          const Tag = b.ordered ? "ol" : "ul";
          return (
            <Tag
              key={idx}
              className={`${b.ordered ? "list-decimal" : "list-disc"} pl-5 space-y-1 text-sm`}
            >
              {b.items.map((item, ii) => (
                <li key={ii}>{renderInlineMathAndCode(item)}</li>
              ))}
            </Tag>
          );
        }

        if (b.type === "image") {
          return (
            <figure key={idx} className="rounded-lg border border-border bg-muted/20 p-2 space-y-1.5">
              <div className="relative group inline-block max-w-full">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={b.url}
                  alt={b.alt || "Question diagram"}
                  className="max-h-80 w-auto max-w-full rounded object-contain cursor-zoom-in"
                  onClick={() => setZoomedImg({ url: b.url, alt: b.alt })}
                />
                <button
                  type="button"
                  onClick={() => setZoomedImg({ url: b.url, alt: b.alt })}
                  className="absolute top-2 right-2 rounded bg-background/85 border border-border p-1 text-xs opacity-80 hover:opacity-100"
                  title="Zoom image"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
              </div>
              {b.caption && <figcaption className="text-xs text-muted-foreground">{b.caption}</figcaption>}
            </figure>
          );
        }

        if (b.type === "code") {
          return (
            <div key={idx} className="rounded-lg border border-border bg-muted/40 overflow-hidden">
              {(b.title || b.language) && (
                <div className="px-3 py-1.5 border-b border-border bg-muted/60 text-[11px] font-medium flex items-center justify-between">
                  <span>{b.title || "Code"}</span>
                  {b.language && <span className="uppercase font-mono text-muted-foreground">{b.language}</span>}
                </div>
              )}
              <pre className="p-3 text-xs font-mono overflow-x-auto whitespace-pre leading-relaxed">
                <code>{b.code}</code>
              </pre>
            </div>
          );
        }

        if (b.type === "table") {
          return (
            <div key={idx} className="space-y-1">
              {b.caption && <div className="text-xs font-semibold text-muted-foreground">{b.caption}</div>}
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-xs border-collapse">
                  {b.headers.length > 0 && (
                    <thead className="bg-muted/60 border-b border-border">
                      <tr>
                        {b.headers.map((h, hi) => (
                          <th key={hi} className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                  )}
                  <tbody>
                    {b.rows.map((row, ri) => (
                      <tr key={ri} className="border-b border-border/50 last:border-0">
                        {row.map((cell, ci) => (
                          <td key={ci} className="px-3 py-1.5 whitespace-nowrap font-mono text-[11px]">
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          );
        }

        if (b.type === "math") {
          const html = katex.renderToString(b.latex, {
            throwOnError: false,
            displayMode: b.display !== false,
            strict: false,
          });
          return (
            <div
              key={idx}
              className="rounded-md bg-muted/30 border border-border/60 px-3 py-2 overflow-x-auto"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        }

        if (b.type === "io_example") {
          return (
            <div key={idx} className="rounded-lg border border-border bg-muted/30 p-3 text-xs space-y-2">
              <div>
                <div className="font-semibold">Input:</div>
                <pre className="font-mono mt-1 whitespace-pre-wrap break-words">{b.input}</pre>
              </div>
              <div>
                <div className="font-semibold">Output:</div>
                <pre className="font-mono mt-1 whitespace-pre-wrap break-words">{b.output}</pre>
              </div>
              {b.explanation && (
                <div>
                  <div className="font-semibold text-muted-foreground">Explanation:</div>
                  <div className="text-muted-foreground whitespace-pre-wrap mt-0.5">{b.explanation}</div>
                </div>
              )}
            </div>
          );
        }

        if (b.type === "constraints") {
          return (
            <div key={idx} className="rounded-lg border border-border bg-muted/25 p-3 text-xs space-y-1">
              <div className="font-semibold uppercase tracking-wider text-muted-foreground">Constraints</div>
              <ul className="list-disc pl-4 space-y-0.5 font-mono">
                {b.items.flatMap(c => c.split(/;\s*|\r?\n/).map(item => item.trim()).filter(Boolean)).map((c, ci) => (
                  <li key={ci}>{renderInlineMathAndCode(c)}</li>
                ))}
              </ul>
            </div>
          );
        }

        return null;
      })}

      {zoomedImg && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          onClick={() => setZoomedImg(null)}
        >
          <div className="relative max-w-4xl max-h-[90vh]" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setZoomedImg(null)}
              className="absolute -top-3 -right-3 rounded-full bg-background border border-border p-1.5 shadow"
              aria-label="Close zoom"
            >
              <X className="h-4 w-4" />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={zoomedImg.url}
              alt={zoomedImg.alt || "Zoomed question image"}
              className="max-h-[85vh] max-w-full rounded-lg object-contain bg-background"
            />
          </div>
        </div>
      )}
    </div>
  );
}
