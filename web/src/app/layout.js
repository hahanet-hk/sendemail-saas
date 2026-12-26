export const metadata = { title: 'SendEmail.ai — SaaS Console', description: 'Email Verification & Dual-Mode Delivery Platform' };
export default function RootLayout({ children }) {
  return (
    <html lang="zh-Hant" style={{ background: '#f8fafc' }}>
      <body style={{ margin: 0, fontFamily: 'system-ui, -apple-system, sans-serif', background: '#f8fafc', color: '#0f172a' }}>
        {children}
      </body>
    </html>
  );
}
