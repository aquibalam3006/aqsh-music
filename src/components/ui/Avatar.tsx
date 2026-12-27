import { Thumb } from "./Thumb";
import "./avatar.css";

/** Initials (or a quiet mark) where there's no picture. */
export function Avatar({ url, name, size = 96 }: { url: string | null; name: string; size?: number }) {
  const initials =
    name
      .split(/[\s_.@-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("") || "·";
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.36 }} data-avatar={url ? "image" : "initials"}>
      {url ? (
        <Thumb url={url} size={size} eager />
      ) : (
        <span aria-hidden="true">{initials}</span>
      )}
    </span>
  );
}
