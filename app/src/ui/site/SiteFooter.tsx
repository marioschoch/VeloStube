import type { ReactNode } from 'react';
import { useT } from '@/ui/i18n';

export const REPO_URL = 'https://github.com/marioschoch/VeloStube';

export function SiteFooter({ children }: { children?: ReactNode }) {
  const t = useT();
  return (
    <footer className="site-footer">
      <div className="wrap">
        <p>{t('footer.sources')}</p>
        <div className="site-footer-links">
          {children}
          <a href={REPO_URL}>GitHub</a>
        </div>
      </div>
    </footer>
  );
}
