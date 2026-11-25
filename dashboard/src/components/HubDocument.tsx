"use client";

import Markdown from "react-markdown";
import gfm from "remark-gfm";
import type { TeamFeed } from "@/lib/types";

export type HubDoc = NonNullable<TeamFeed["document"]>;
export function notionId(value: string) {
  try {
    const u = new URL(value);
    return /(^|\.)notion\.(so|com)$/i.test(u.hostname) ? u.pathname.match(/[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i)?.[0] : undefined;
  } catch { return undefined; }
}
export function MarkdownBody({text, onPage}:{text:string;onPage?:(id:string)=>void}) {
  return <div className="hub-prose"><Markdown remarkPlugins={[gfm]} components={{
    a: ({href,children}) => {
      const id = href && notionId(href);
      return id && onPage ? <button className="doc-link" onClick={()=>onPage(id)}>{children}</button> : <a href={href} target="_blank" rel="noreferrer">{children}</a>;
    },
    table: ({children}) => <div className="doc-table"><table>{children}</table></div>,
    img: ({src,alt}) => typeof src === "string" ? <a href={src} target="_blank" rel="noreferrer">{alt || "원본 이미지"}</a> : null,
  }}>{text}</Markdown></div>;
}
export default function HubDocument({doc,onPage,onPrepare}:{doc:HubDoc;onPage:(id:string)=>void;onPrepare:(doc:HubDoc)=>void}) {
  // Preserve literal code and convert the rich text tags emitted by Notion.
  const blocks = doc.markdown.split(/(^\s*\x60\x60\x60[\s\S]*?^\s*\x60\x60\x60[^\n]*)/gm);
  const markdown = blocks.map((part,i) => i % 2 ? part : part
    .replace(/<\/?(?:b|strong)>/gi,"**").replace(/<\/?(?:i|em)>/gi,"*")
    .replace(/<\/?code>/gi,"\x60").replace(/<br\s*\/?>/gi,"  \n")
    .replace(/<(page|database|mention) url="(https:\/\/[^"]+)"[^>]*>([^<]+)<\/\1>/gi,"[$3]($2)")
    .replace(/<empty-block\s*\/>/gi,"\n").replace(/<summary>(.*?)<\/summary>/g,"**$1**")
    .replace(/<\/?(?:details|toggle|summary)[^>]*>/g,"")).join("");
  return <article className="hub-paper"><div className="paper-meta"><span className="notion-tile">N</span> Notion <a href={doc.url} target="_blank" rel="noreferrer">원본 열기 ↗</a><button className="prepare-doc" onClick={()=>onPrepare(doc)}>이 문서로 Codex에 요청</button></div><h2>{doc.title}</h2>{doc.fields?.length ? <dl className="doc-fields">{doc.fields.map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl> : null}<MarkdownBody text={markdown} onPage={onPage}/></article>;
}
