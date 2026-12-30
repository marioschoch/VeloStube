import { Link } from 'react-router';
import { Logo } from './Logo';

export function Brand() {
  return (
    <Link to="/" className="brand" aria-label="VeloStube – Start">
      <Logo />
      VeloStube
    </Link>
  );
}
