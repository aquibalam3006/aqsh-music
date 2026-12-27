import Image from "next/image";
import light from "../../../public/brand/aqsh-logo-light.png";

/**
 * The full AQSH MUSIC logo with light letters, for the site's dark ground (the original's are
 * black). Decorative: the link or heading around it carries the name. Set the height with a class.
 */
export function Logo({ className, sizes = "120px" }: { className?: string; sizes?: string }) {
  return <Image src={light} alt="" sizes={sizes} loading="eager" draggable={false} className={className} />;
}
