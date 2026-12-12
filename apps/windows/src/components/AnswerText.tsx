import Markdown from 'react-markdown';

export default function AnswerText({ children }: { children: string }) {
  return (
    <div className="answer-text">
      <Markdown skipHtml components={{
        a: ({ children }) => <span>{children}</span>,
        img: ({ alt }) => <span>{alt}</span>,
      }}>{children}</Markdown>
    </div>
  );
}
