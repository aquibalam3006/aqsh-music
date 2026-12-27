type Props = {
  text: string;
};

/**
 * Text split into one inline span per character, for letter-by-letter reveals.
 * The split is rendered by React (not by a DOM-mutating splitter), so React
 * keeps ownership of every node and later text changes stay safe.
 *
 * Inline spans only: no layout change, and `text-overflow: ellipsis` still
 * works. Wrap in an `aria-hidden` element next to an `sr-only` copy when
 * screen readers might read the letters one by one.
 */
export function Chars({ text }: Props) {
  return (
    <>
      {Array.from(text).map((char, i) => (
        <span key={i} data-char="" data-reveal="">
          {char}
        </span>
      ))}
    </>
  );
}
