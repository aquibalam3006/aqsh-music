import { useId } from "react";

/*
 * The name in poster-size letters, lime to pink. The shapes are the site's own Montserrat (weight
 * 800, drawn a quarter taller), kept as merged outlines so they are sharp at any size and need no font.
 */
const LETTERS = {
  a: "M309 25H504L814 900H608L553 730H257L202 900H0L309 25ZM495 547 405 268 315 547H495Z",
  q: "M1161 910Q1120 902 1082 884Q1011 850 959 788Q906 727 877 644Q848 561 848 462Q848 363 877 281Q906 198 959 137Q1011 75 1082 41Q1153 8 1237 8Q1322 8 1392 41Q1463 75 1515 136Q1567 198 1597 281Q1626 363 1626 463Q1626 561 1597 644Q1567 727 1515 789Q1463 850 1392 884Q1390 885 1388 886Q1389 886 1389 887Q1409 913 1428 924Q1448 934 1470 934Q1528 934 1576 873L1662 1002Q1589 1111 1466 1111Q1421 1111 1382 1099Q1343 1088 1305 1061Q1268 1035 1227 990Q1197 956 1161 910ZM1311 695Q1346 678 1371 645Q1397 612 1411 565Q1426 519 1426 462Q1426 405 1411 359Q1397 313 1371 280Q1346 247 1311 230Q1277 212 1237 212Q1197 212 1163 230Q1128 247 1102 280Q1077 313 1062 359Q1048 405 1048 462Q1048 519 1062 565Q1077 612 1102 645Q1128 678 1163 695Q1197 713 1237 713Q1277 713 1311 695Z",
  s: "M1825 891Q1746 864 1696 822L1761 639Q1808 677 1870 701Q1931 724 1992 724Q2033 724 2058 716Q2083 707 2094 691Q2106 675 2106 653Q2106 624 2084 606Q2062 589 2027 578Q1992 566 1950 555Q1907 544 1865 527Q1822 509 1787 481Q1752 453 1730 407Q1708 361 1708 291Q1708 213 1743 149Q1777 85 1846 46Q1915 8 2018 8Q2087 8 2153 27Q2220 46 2272 84L2211 267Q2161 233 2112 217Q2063 201 2017 201Q1976 201 1951 211Q1926 222 1915 239Q1904 257 1904 278Q1904 307 1926 324Q1947 341 1983 352Q2018 362 2060 373Q2103 384 2145 402Q2188 419 2223 447Q2258 475 2280 520Q2301 566 2301 635Q2301 711 2267 775Q2232 840 2164 878Q2095 917 1991 917Q1905 917 1825 891Z",
  h: "M2336 25H2534V353H2804V25H3002V900H2804V559H2534V900H2336V25Z",
} as const;

const NAMES = ["a", "q", "s", "h"] as const;
/** Across the whole word, in its own units. */
const ACROSS = { gradientUnits: "userSpaceOnUse", x1: 0, y1: 0, x2: 3002, y2: 0 } as const;

function Face({ id }: { id: string }) {
  return (
    <linearGradient id={id} {...ACROSS}>
      <stop offset="0" stopColor="var(--lime)" />
      <stop offset="0.3" stopColor="#e6fb9f" />
      <stop offset="0.5" stopColor="#ffffff" />
      <stop offset="0.72" stopColor="#ffa9d2" />
      <stop offset="1" stopColor="var(--pink)" />
    </linearGradient>
  );
}

/** The flat word. Fills the box it is given. Decorative, like the raised one: the name is always in text nearby. */
export function Wordmark({ className }: { className?: string }) {
  const id = useId();
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 8 3002 1104" preserveAspectRatio="none" className={className}>
      <defs>
        <Face id={id} />
      </defs>
      {NAMES.map((l) => (
        <path key={l} className="wordmark-letter" fill={`url(#${id})`} d={LETTERS[l]} />
      ))}
    </svg>
  );
}

/** How deep the raised letters are: this many copies of each, one under the other. */
const DEPTH = Array.from({ length: 11 }, (_, i) => 44 - i * 4);

/** The word as solid letters standing on the ground, each with its own shadow falling towards the viewer. */
export function RaisedWordmark({ className }: { className?: string }) {
  const id = useId();
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 8 3002 1260" preserveAspectRatio="none" className={className}>
      <defs>
        <Face id={`${id}face`} />
        <linearGradient id={`${id}side`} {...ACROSS}>
          <stop offset="0" stopColor="#5f7a10" />
          <stop offset="0.3" stopColor="#7d8c4a" />
          <stop offset="0.5" stopColor="#8b8a88" />
          <stop offset="0.72" stopColor="#965873" />
          <stop offset="1" stopColor="#8c1f56" />
        </linearGradient>
        {/* The shadow is strongest at the letters' feet (its own top, drawn upside down). */}
        <linearGradient id={`${id}fade`} gradientUnits="userSpaceOnUse" x1="0" y1="940" x2="0" y2="1255">
          <stop offset="0" stopColor="#fff" stopOpacity="0.6" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <mask id={`${id}mask`} maskUnits="userSpaceOnUse" x="-100" y="900" width="3202" height="368">
          <rect x="-100" y="900" width="3202" height="368" fill={`url(#${id}fade)`} />
        </mask>
        {NAMES.map((l) => (
          <path key={l} id={id + l} d={LETTERS[l]} />
        ))}
      </defs>
      <g className="wordmark-shadow" mask={`url(#${id}mask)`}>
        <g transform="translate(0 1264) scale(1 -0.36)" fill={`url(#${id}face)`}>
          {NAMES.map((l) => (
            <use key={l} href={`#${id}${l}`} />
          ))}
        </g>
      </g>
      {NAMES.map((l) => (
        <g key={l} className="wordmark-letter" data-letter={l}>
          <g fill={`url(#${id}side)`}>
            {DEPTH.map((y) => (
              <use key={y} href={`#${id}${l}`} y={y} />
            ))}
          </g>
          <use href={`#${id}${l}`} fill={`url(#${id}face)`} stroke="#fff" strokeOpacity={0.4} vectorEffect="non-scaling-stroke" />
        </g>
      ))}
    </svg>
  );
}
