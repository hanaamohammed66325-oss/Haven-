// The four Workspace environments, drawn in code in the theme's own colours
// (original art; each scene reads its colours from the active theme). Parts
// marked with data-part move gently when their card is pointed at or focused.
import s from "./hub.module.css";

const props = { viewBox: "0 0 240 140", "aria-hidden": true, focusable: false, className: s.art } as const;

export function StudyScene() {
  return (
    <svg {...props}>
      <rect x="18" y="112" width="204" height="6" rx="3" className={s.fillInk} opacity=".14" />
      {/* open book */}
      <g data-part="book">
        <path d="M44 106c14-6 30-6 44 0V54c-14-6-30-6-44 0z" className={s.fillPaper} />
        <path d="M88 106c14-6 30-6 44 0V54c-14-6-30-6-44 0z" className={s.fillPaper} />
        <path d="M44 106c14-6 30-6 44 0M88 106c14-6 30-6 44 0M88 54v52" className={s.strokeInk} />
        <path d="M54 66h24M54 76h24M54 86h16M98 66h24M98 76h18" className={s.strokeMuted} />
      </g>
      {/* pomodoro timer */}
      <g data-part="timer">
        <circle cx="176" cy="74" r="30" className={s.fillPaper} />
        <circle cx="176" cy="74" r="30" className={s.strokeBrass} strokeWidth="4" fill="none" />
        <path d="M176 74V56" className={s.strokeInk} data-part="hand" />
        <circle cx="176" cy="74" r="3.5" className={s.fillInk} />
        <rect x="170" y="36" width="12" height="7" rx="3" className={s.fillBrass} />
      </g>
      {/* leaf */}
      <path d="M210 112c0-14 6-24 14-28-1 12-6 22-14 28z" className={s.fillPrimary} opacity=".55" data-part="leaf" />
    </svg>
  );
}

export function CalendarScene() {
  const cells = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 5; c++) {
    cells.push(<rect key={`${r}-${c}`} x={92 + c * 19} y={64 + r * 15} width="13" height="10" rx="3" className={s.fillSoft} />);
  }
  return (
    <svg {...props}>
      <g data-part="back">
        <rect x="58" y="34" width="112" height="86" rx="12" className={s.fillPaper} opacity=".7" transform="rotate(-7 114 77)" />
      </g>
      <g data-part="front">
        <rect x="82" y="30" width="118" height="92" rx="12" className={s.fillPaper} />
        <path d="M82 42a12 12 0 0 1 12-12h94a12 12 0 0 1 12 12v8H82z" className={s.fillPrimary} />
        <rect x="104" y="22" width="6" height="16" rx="3" className={s.fillInk} />
        <rect x="172" y="22" width="6" height="16" rx="3" className={s.fillInk} />
        {cells}
        <circle cx="136.5" cy="84" r="9" className={s.fillBrass} data-part="day" />
      </g>
    </svg>
  );
}

export function GroupScene() {
  const seats = [
    { cx: 78, cy: 96, tone: s.fillPrimary },
    { cx: 120, cy: 112, tone: s.fillBrass },
    { cx: 162, cy: 96, tone: s.fillInkSoft },
    { cx: 120, cy: 78, tone: s.fillPrimarySoftStrong },
  ];
  return (
    <svg {...props}>
      {/* shared board */}
      <g data-part="board">
        <rect x="74" y="12" width="92" height="48" rx="9" className={s.fillPaper} />
        <rect x="82" y="20" width="22" height="7" rx="3" className={s.fillPrimary} />
        <rect x="109" y="20" width="22" height="7" rx="3" className={s.fillBrass} />
        <rect x="136" y="20" width="22" height="7" rx="3" className={s.fillInkSoft} />
        <rect x="82" y="32" width="22" height="9" rx="3" className={s.fillSoft} />
        <rect x="82" y="45" width="22" height="9" rx="3" className={s.fillSoft} />
        <rect x="109" y="32" width="22" height="9" rx="3" className={s.fillSoft} />
        <rect x="136" y="32" width="22" height="9" rx="3" className={s.fillSoft} />
      </g>
      {/* table and members */}
      <ellipse cx="120" cy="100" rx="58" ry="16" className={s.fillPaper} />
      {seats.map((seat, i) => (
        <g key={i} data-part="seat" style={{ ["--i" as string]: i }}>
          <circle cx={seat.cx} cy={seat.cy - 14} r="9" className={seat.tone} />
          <path d={`M${seat.cx - 13} ${seat.cy + 4}a13 11 0 0 1 26 0z`} className={seat.tone} />
        </g>
      ))}
    </svg>
  );
}

export function FriendsScene() {
  return (
    <svg {...props}>
      <g data-part="left">
        <circle cx="88" cy="60" r="16" className={s.fillPrimarySoftStrong} />
        <path d="M62 112a26 24 0 0 1 52 0z" className={s.fillPrimarySoftStrong} />
      </g>
      <g data-part="right">
        <circle cx="152" cy="60" r="16" className={s.fillInkSoft} />
        <path d="M126 112a26 24 0 0 1 52 0z" className={s.fillInkSoft} />
      </g>
      <g data-part="middle">
        <circle cx="120" cy="54" r="19" className={s.fillPrimary} />
        <path d="M89 116a31 28 0 0 1 62 0z" className={s.fillPrimary} />
      </g>
      <g data-part="plus">
        <circle cx="176" cy="36" r="14" className={s.fillBrass} />
        <path d="M176 29v14M169 36h14" className={s.strokePaper} />
      </g>
    </svg>
  );
}
