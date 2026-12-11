import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import "./factory-delivery.css";

export function TaskMarkdown({ body }: { body: string }) {
  return (
    <div className="live-delivery-markdown">
      <ReactMarkdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ children, href }) =>
            href && /^(https?:\/\/|mailto:)/i.test(href) ? (
              <a href={href} rel="noreferrer noopener" target="_blank">
                {children}
              </a>
            ) : (
              <span>{children}</span>
            ),
          table: ({ children }) => (
            <div
              className="live-table-scroll"
              tabIndex={0}
              role="region"
              aria-label="表格内容"
            >
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {body}
      </ReactMarkdown>
    </div>
  );
}
