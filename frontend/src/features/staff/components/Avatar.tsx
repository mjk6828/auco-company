import type { AvatarLook } from "../types";

type Props = AvatarLook & {
  size?: number;
  walking?: boolean;
  typing?: boolean;
  sad?: boolean;
  /** Hand up: waiting for the owner's approval. */
  raising?: boolean;
  /** 👑 the team lead. */
  crown?: boolean;
  className?: string;
};

function darken(hex: string, amt = 0.18) {
  const n = parseInt(hex.slice(1), 16);
  const f = (c: number) => Math.max(0, Math.round(c * (1 - amt)));
  const r = f(n >> 16), g = f((n >> 8) & 255), b = f(n & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
}

const CAP =
  "M9.5 25 C9 13 16.5 8.5 24 8.5 C31.5 8.5 39 13 38.5 25 C35.5 19.5 30.5 17.5 24 18 C17.5 17.5 12.5 19.5 9.5 25 Z";

/** Original chibi character, drawn in a 48×64 box with the feet at the bottom. */
export function Avatar({ skin, hair, hair_style, shirt, size = 48, walking, typing, sad, raising, crown, className }: Props) {
  const hairDark = darken(hair);
  const shirtDark = darken(shirt);
  return (
    <svg
      viewBox="0 0 48 64"
      width={size}
      height={(size * 64) / 48}
      className={`${className ?? ""} ${walking ? "avatar-walking" : typing ? "avatar-typing" : "avatar-idle"}`}
      aria-hidden
    >
      <ellipse cx="24" cy="61" rx="11" ry="2.8" fill="#000" opacity="0.12" />
      <g className="avatar-body">
        {/* long hair behind the head */}
        {hair_style === 1 && <path d="M10 24 Q8 42 13 45 L35 45 Q40 42 38 24 Z" fill={hair} />}
        {/* legs */}
        <g className="avatar-legs">
          <rect className="leg-l" x="17" y="49" width="6" height="10" rx="3" fill="#4A4A68" />
          <rect className="leg-r" x="25" y="49" width="6" height="10" rx="3" fill="#4A4A68" />
        </g>
        {/* body */}
        <rect x="13.5" y="35" width="21" height="17" rx="8" fill={shirt} />
        <path d="M19 35.5 Q24 40 29 35.5" stroke={shirtDark} strokeWidth="1.4" fill="none" strokeLinecap="round" />
        {/* arms */}
        <g className="avatar-arms">
          <ellipse className="arm-l" cx="13.5" cy="43" rx="3.2" ry="5" fill={shirt} stroke={shirtDark} strokeWidth="0.8" />
          {raising ? (
            // hand up: "I have a question!" (waiting for the owner's approval)
            <g className="arm-raise">
              <ellipse cx="37" cy="31" rx="3.2" ry="6" transform="rotate(20 37 31)" fill={shirt} stroke={shirtDark} strokeWidth="0.8" />
              <circle cx="39.5" cy="23.5" r="3" fill={skin} />
            </g>
          ) : (
            <ellipse className="arm-r" cx="34.5" cy="43" rx="3.2" ry="5" fill={shirt} stroke={shirtDark} strokeWidth="0.8" />
          )}
        </g>
        {/* head */}
        <circle cx="24" cy="24" r="14.5" fill={skin} />
        <circle cx="9.8" cy="26" r="2.6" fill={skin} />
        <circle cx="38.2" cy="26" r="2.6" fill={skin} />
        {/* hair */}
        {hair_style === 2 && <circle cx="24" cy="7.5" r="5.5" fill={hair} stroke={hairDark} strokeWidth="0.8" />}
        {hair_style === 3 &&
          [12, 18, 24, 30, 36].map((x, i) => <circle key={x} cx={x} cy={i % 2 ? 11 : 13} r="5" fill={hair} />)}
        <path d={CAP} fill={hair} />
        <path d="M17 18.5 Q19 22 21 18.3" fill={hair} />
        {/* face */}
        {sad ? (
          <>
            <path d="M17.5 26 l3 1.5 M30.5 26 l-3 1.5" stroke="#3B2F2F" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M21 32.5 Q24 30.5 27 32.5" stroke="#3B2F2F" strokeWidth="1.4" fill="none" strokeLinecap="round" />
          </>
        ) : (
          <>
            <g className="avatar-eyes">
              <ellipse cx="19" cy="27" rx="1.8" ry="2.3" fill="#3B2F2F" />
              <ellipse cx="29" cy="27" rx="1.8" ry="2.3" fill="#3B2F2F" />
              <circle cx="19.6" cy="26.2" r="0.6" fill="#fff" />
              <circle cx="29.6" cy="26.2" r="0.6" fill="#fff" />
            </g>
            <path d="M22 31.5 Q24 33.3 26 31.5" stroke="#3B2F2F" strokeWidth="1.3" fill="none" strokeLinecap="round" />
          </>
        )}
        <ellipse cx="15.5" cy="31" rx="2.4" ry="1.5" fill="#FF8FA3" opacity="0.55" />
        <ellipse cx="32.5" cy="31" rx="2.4" ry="1.5" fill="#FF8FA3" opacity="0.55" />
      </g>
      {crown && (
        <g aria-label="팀장">
          <path d="M15 9 L17 2.5 L21 6.5 L24 1 L27 6.5 L31 2.5 L33 9 Z" fill="#ffc83d" stroke="#d99a00" strokeWidth="1" strokeLinejoin="round" />
          <circle cx="24" cy="5.5" r="1.2" fill="#ff7a8a" />
        </g>
      )}
    </svg>
  );
}
