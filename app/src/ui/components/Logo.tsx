/**
 * The mark: the gable of a house is the frame of a bicycle, its chimney the seat post.
 * The same drawing on red is `public/icons/icon.svg`, from which the PNG icons are made.
 */
export function Logo({ height = 34 }: { height?: number }) {
  return (
    <svg viewBox="0 0 104 64" height={height} width={(height * 104) / 64} fill="none" aria-hidden="true">
      <g stroke="currentColor" strokeWidth="8">
        <circle cx="20" cy="44" r="16" />
        <circle cx="84" cy="44" r="16" />
      </g>
      <g stroke="var(--red)" strokeWidth="9">
        <path d="M20 44 52 11 84 44" strokeLinecap="round" />
        <path d="M33 32V9" />
      </g>
    </svg>
  );
}
