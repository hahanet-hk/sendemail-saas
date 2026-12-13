export default function robots() {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/api/', '/dns-share/'],
      },
    ],
    sitemap: 'https://www.sendemail.ai/sitemap.xml',
  };
}
