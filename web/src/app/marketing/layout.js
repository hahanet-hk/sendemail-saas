/**
 * Marketing document language. Console root layout stays zh-Hant;
 * this nested layout only wraps /marketing/* so www pages can set lang per request via children.
 * Actual `lang` attribute is applied on a wrapper because Next root <html> is shared —
 * we set lang on the marketing landmark for a11y/SEO helpers; middleware host still separates www vs app.
 */
import './marketing.css';

export default function MarketingLayout({ children }) {
  return (
    <div data-marketing-root="true" lang="en">
      {children}
    </div>
  );
}
