"use client";

export type PandaMood = "idle" | "look" | "hide" | "peek" | "happy";

const INK = "#1E1E1E";
const PINK = "#F4A5AE";
const SPRING = "transform 0.45s cubic-bezier(0.34, 1.56, 0.64, 1)";

function Paw({ x, y, move }: { x: number; y: number; move: string }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <g style={{ transform: move, transition: SPRING }}>
        <ellipse rx="30" ry="27" fill={INK} />
        <ellipse cy="5" rx="13" ry="11" fill={PINK} />
        <circle cx="-15" cy="-12" r="5.5" fill={PINK} />
        <circle cy="-18" r="5.5" fill={PINK} />
        <circle cx="15" cy="-12" r="5.5" fill={PINK} />
      </g>
    </g>
  );
}

export default function PandaLogo({ mood, look = 0 }: { mood: PandaMood; look?: number }) {
  const covering = mood === "hide" || mood === "peek";
  const happy = mood === "happy";
  const leftPaw = covering ? "translate(18px, -98px)" : "translate(0px, 0px)";
  const rightPaw =
    mood === "peek" ? "translate(20px, -72px)" : covering ? "translate(-18px, -98px)" : "translate(0px, 0px)";
  const fx = mood === "look" ? look * 4 : 0;
  const fy = mood === "look" ? 3 : 0;
  const px = mood === "look" ? look * 3.5 : mood === "peek" ? -3.5 : 0;
  const py = mood === "look" ? 3 : mood === "peek" ? 2 : 0;

  return (
    <svg
      viewBox="0 0 360 250"
      className="block h-auto w-[min(88vw,360px)]"
      role="img"
      aria-label="Panda"
      style={happy ? { animation: "panda-bounce 0.55s ease-in-out 2" } : undefined}
    >
      <style>{`
        @keyframes panda-blink { 0%,93%,100% { transform: scaleY(1); } 96% { transform: scaleY(0.08); } }
        @keyframes panda-bounce { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-9px); } }
        .panda-eyes { animation: panda-blink 4.5s infinite; transform-box: fill-box; transform-origin: center; }
      `}</style>

      <circle cx="102" cy="64" r="30" fill={INK} />
      <circle cx="258" cy="64" r="30" fill={INK} />
      <circle cx="102" cy="64" r="13" fill="#3A3A3A" />
      <circle cx="258" cy="64" r="13" fill="#3A3A3A" />

      <ellipse cx="180" cy="150" rx="115" ry="112" fill="#FFFFFF" />
      <ellipse cx="180" cy="150" rx="115" ry="112" fill="none" stroke="#E4E6DA" strokeWidth="3" />

      <g style={{ transform: `translate(${fx}px, ${fy}px)`, transition: "transform 0.25s ease-out" }}>
        <ellipse cx="136" cy="142" rx="27" ry="34" fill={INK} transform="rotate(25 136 142)" />
        <ellipse cx="224" cy="142" rx="27" ry="34" fill={INK} transform="rotate(-25 224 142)" />

        <g style={{ opacity: happy ? 0 : 1, transition: "opacity 0.15s" }}>
          <g className="panda-eyes">
            <circle cx="136" cy="140" r="12" fill="#FFFFFF" />
            <circle cx="224" cy="140" r="12" fill="#FFFFFF" />
            <g style={{ transform: `translate(${px}px, ${py}px)`, transition: "transform 0.2s ease-out" }}>
              <circle cx="136" cy="140" r="7" fill={INK} />
              <circle cx="224" cy="140" r="7" fill={INK} />
              <circle cx="138.5" cy="137.5" r="2.4" fill="#FFFFFF" />
              <circle cx="226.5" cy="137.5" r="2.4" fill="#FFFFFF" />
            </g>
          </g>
        </g>
        <g
          style={{ opacity: happy ? 1 : 0, transition: "opacity 0.15s" }}
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="4.5"
          strokeLinecap="round"
        >
          <path d="M124 146 Q136 130 148 146" />
          <path d="M212 146 Q224 130 236 146" />
        </g>

        <ellipse cx="108" cy="178" rx="15" ry="10" fill={PINK} opacity={happy ? 0.8 : 0.5} />
        <ellipse cx="252" cy="178" rx="15" ry="10" fill={PINK} opacity={happy ? 0.8 : 0.5} />

        <path d="M166 166 Q180 158 194 166 Q192 180 180 184 Q168 180 166 166Z" fill={INK} />
        {happy ? (
          <>
            <path d="M162 190 Q180 226 198 190 Z" fill="#C94B5A" stroke={INK} strokeWidth="3" strokeLinejoin="round" />
            <ellipse cx="180" cy="205" rx="8" ry="5" fill={PINK} />
          </>
        ) : (
          <path
            d="M180 184 L180 190 M162 190 Q180 206 180 190 Q180 206 198 190"
            fill="none"
            stroke={INK}
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </g>

      <Paw x={118} y={238} move={leftPaw} />
      <Paw x={242} y={238} move={rightPaw} />
    </svg>
  );
}

export function BambooSide({ side }: { side: "left" | "right" }) {
  const nodes = [60, 170, 290, 400, 520];
  const bigLeaves: number[][] = [[110, -14], [330, -8], [470, -20]];
  const smallLeaves: number[][] = [[230, 10], [430, 18]];
  const leaf = "M0 0 C14 -22 44 -26 64 -8 C44 8 16 10 0 0Z";
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 100 600"
      preserveAspectRatio="xMinYMin slice"
      className={`pointer-events-none absolute top-0 h-full w-24 sm:w-32 ${side === "left" ? "left-0" : "right-0"}`}
      style={side === "right" ? { transform: "scaleX(-1)" } : undefined}
    >
      <rect x="10" y="0" width="22" height="600" rx="6" fill="#86BB5E" />
      <rect x="14" y="0" width="5" height="600" fill="#A9D880" opacity="0.7" />
      <rect x="46" y="0" width="17" height="600" rx="6" fill="#6FA84E" />
      <rect x="49" y="0" width="4" height="600" fill="#8CC166" opacity="0.6" />
      {nodes.map((y) => (
        <g key={y}>
          <rect x="8" y={y} width="26" height="7" rx="3.5" fill="#5F9944" />
          <rect x="44" y={y + 40} width="21" height="6" rx="3" fill="#4E8A38" />
        </g>
      ))}
      {bigLeaves.map(([y, r]) => (
        <path key={`b${y}`} d={leaf} fill="#6DAE48" transform={`translate(30 ${y}) rotate(${r})`} />
      ))}
      {smallLeaves.map(([y, r]) => (
        <path key={`s${y}`} d={leaf} fill="#8CC95F" transform={`translate(62 ${y}) rotate(${r}) scale(0.8)`} />
      ))}
    </svg>
  );
}